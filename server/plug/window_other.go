//go:build !windows

package plug

import (
	"errors"
	"os"
	"unsafe"

	"github.com/ebitengine/purego"
)

// Windows of X11, which Wayland desktops open too. The library is only loaded when a window is asked for.

type window struct{ h uintptr }

var (
	x11       map[string]uintptr
	display   uintptr
	wmDelete  uintptr
	closing   bool
	newW      int
	newH      int
	hasNew    bool
	toldW     int
	toldH     int
	watched   = map[int32]uint32{}
	pollProc  uintptr
	xRequired = []string{"XOpenDisplay", "XDefaultRootWindow", "XCreateSimpleWindow", "XStoreName", "XInternAtom", "XSetWMProtocols", "XChangeProperty", "XSelectInput", "XMapRaised", "XDestroyWindow", "XResizeWindow", "XPending", "XNextEvent", "XFlush", "XSetWMNormalHints", "XSync"}
)

func windowAPI() string {
	if os.Getenv("DISPLAY") == "" {
		return ""
	}
	return "x11"
}

func sharp() {}

func scale() float64 { return 1 }

func x(name string, args ...uintptr) uintptr { return call(x11[name], args...) }

func newWindow(title string, w, h int, sizable bool) (window, error) {
	if x11 == nil {
		l, err := purego.Dlopen("libX11.so.6", purego.RTLD_NOW|purego.RTLD_GLOBAL)
		if err != nil {
			return window{}, errors.New("plugin windows need libX11")
		}
		m := map[string]uintptr{}
		for _, n := range xRequired {
			if m[n], err = purego.Dlsym(l, n); err != nil {
				return window{}, err
			}
		}
		x11 = m
		if display = x("XOpenDisplay", 0); display == 0 {
			x11 = nil
			return window{}, errors.New("the screen can't be reached")
		}
		wmDelete = x("XInternAtom", display, ptr(cstr("WM_DELETE_WINDOW")), 0)
	}
	win := window{x("XCreateSimpleWindow", display, x("XDefaultRootWindow", display), 0, 0, uintptr(w), uintptr(h), 0, 0, 0)}
	x("XStoreName", display, win.h, ptr(cstr(title)))
	x("XSetWMProtocols", display, win.h, ptr(keep(&[1]uintptr{wmDelete})), 1)
	above := keep(&[1]uintptr{x("XInternAtom", display, ptr(cstr("_NET_WM_STATE_ABOVE")), 0)}) // above the browser, where Fragor is
	x("XChangeProperty", display, win.h, x("XInternAtom", display, ptr(cstr("_NET_WM_STATE")), 0), 4, 32, 0, ptr(above), 1)
	if !sizable {
		win.fix(w, h)
	}
	x("XSelectInput", display, win.h, 1<<17)
	x("XMapRaised", display, win.h)
	x("XSync", display, 0)
	closing, hasNew, toldW, toldH = false, false, w, h
	return win, nil
}

// fix says that the window has this size and no other.
func (w window) fix(a, b int) {
	h := &struct {
		Flags int64
		N     [17]int32
		_     [16]byte
	}{Flags: 16 | 32}
	h.N[4], h.N[5], h.N[6], h.N[7] = int32(a), int32(b), int32(a), int32(b)
	x("XSetWMNormalHints", display, w.h, uintptr(unsafe.Pointer(h)))
}

func (w window) handle() uintptr { return w.h }
func (w window) front()          { x("XMapRaised", display, w.h); x("XFlush", display) }
func (w window) close()          { x("XDestroyWindow", display, w.h); x("XSync", display, 0) }
func (w window) resize(a, b int) {
	toldW, toldH = a, b
	x("XResizeWindow", display, w.h, uintptr(a), uintptr(b))
	x("XFlush", display)
}
func (w window) resized() (int, int, bool) {
	ok := hasNew && (newW != toldW || newH != toldH)
	hasNew = false
	if ok {
		toldW, toldH = newW, newH
	}
	return newW, newH, ok
}
func (w window) scalesItself() bool { return true }
func (w window) wantsToClose() bool { c := closing; closing = false; return c }

func windowMessages() {
	if x11 == nil {
		return
	}
	e := &[24]uint64{}
	for i := 0; i < 200 && int32(x("XPending", display)) > 0; i++ {
		x("XNextEvent", display, ptr(e))
		b := uintptr(unsafe.Pointer(e))
		switch *at[int32](b) {
		case 22: // it has a new size
			newW, newH, hasNew = int(*at[int32](b + 56)), int(*at[int32](b + 60)), true
		case 33: // the user closes it
			if *at[uintptr](b + 56) == wmDelete {
				closing = true
			}
		}
	}
}

// Plugins on Linux let the host watch the connections of their windows.
func watchFiles() {
	set := func(_, fd, flags uintptr) uintptr { watched[int32(fd)] = uint32(flags); return 1 }
	vtables["clap.posix-fd-support"] = table(set, set, func(_, fd uintptr) uintptr { delete(watched, int32(fd)); return 1 })
}

type pollT struct {
	FD         int32
	Want, Have int16
}

func watch(fd int32)   { watched[fd] = 1 }
func unwatch(fd int32) { delete(watched, fd) }

// pollFiles says which of them have something to tell.
func pollFiles(on func(fd int32, flags uint32)) {
	if len(watched) == 0 {
		return
	}
	if pollProc == 0 {
		pollProc, _ = purego.Dlsym(purego.RTLD_DEFAULT, "poll")
		if pollProc == 0 {
			return
		}
	}
	l := make([]pollT, 0, len(watched))
	for fd, f := range watched {
		l = append(l, pollT{FD: fd, Want: int16(f&1 | f&2<<1)})
	}
	if int32(call(pollProc, ptr(&l[0]), uintptr(len(l)), 0)) <= 0 {
		return
	}
	for _, p := range l {
		if h := uint32(p.Have); h != 0 {
			on(p.FD, h&1|h&4>>1|boolean32(h&0x18 != 0)<<2)
		}
	}
}

func boolean32(b bool) uint32 { return uint32(boolean(b)) }
