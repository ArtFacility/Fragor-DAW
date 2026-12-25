package plug

import (
	"errors"
	"strings"
	"sync/atomic"
	"syscall"
	"unsafe"
)

var (
	user32   = syscall.NewLazyDLL("user32.dll")
	class    uintptr
	closing  atomic.Bool
	newSize  atomic.Uint64
	defProc  = user32.NewProc("DefWindowProcW")
	peek     = user32.NewProc("PeekMessageW")
	transl   = user32.NewProc("TranslateMessage")
	dispatch = user32.NewProc("DispatchMessageW")
)

type (
	window struct{ h, style uintptr }
	wndT   struct {
		Size, Style                        uint32
		Proc                               uintptr
		ClsExtra, WndExtra                 int32
		Instance, Icon, Cursor, Background uintptr
		Menu, Name                         *uint16
		IconSm                             uintptr
	}
	rectT struct{ L, T, R, B int32 }
	msgT  struct {
		H          uintptr
		Msg        uint32
		W, L       uintptr
		Time       uint32
		X, Y, Priv int32
	}
)

func windowAPI() string { return "win32" }

// sharp says that this process looks after the scale of the screen itself. It must be said before anybody asks for that
// scale, plugins included, or everything is told 100 %.
func sharp() {
	if p := user32.NewProc("SetProcessDpiAwarenessContext"); p.Find() == nil {
		_, _, _ = p.Call(^uintptr(3)) // each screen at its own
	}
}

func scale() float64 {
	if p := user32.NewProc("GetDpiForSystem"); p.Find() == nil {
		d, _, _ := p.Call()
		return float64(d) / 96
	}
	return 1
}

func newWindow(title string, w, h int, sizable bool) (window, error) {
	name, _ := syscall.UTF16PtrFromString("FragorPlugin")
	if class == 0 {
		cursor, _, _ := user32.NewProc("LoadCursorW").Call(0, 32512)
		c := keep(&wndT{Name: name, Cursor: cursor, Proc: syscall.NewCallback(func(h, msg, wp, lp uintptr) uintptr {
			switch uint32(msg) {
			case 0x10: // the user closes it
				closing.Store(true)
				return 0
			case 0x05: // it has a new size
				if wp != 1 {
					newSize.Store(uint64(lp&0xffff)<<32 | uint64(lp>>16&0xffff))
				}
			}
			r, _, _ := defProc.Call(h, msg, wp, lp)
			return r
		})})
		c.Size = uint32(unsafe.Sizeof(*c))
		class, _, _ = user32.NewProc("RegisterClassExW").Call(ptr(c))
	}
	style := uintptr(0x00CF0000 | 0x02000000)
	if !sizable {
		style &^= 0x00050000
	}
	t, _ := syscall.UTF16PtrFromString(title)
	win := window{style: style}
	ow, oh := win.outer(w, h)
	const byDefault = 0x80000000
	var err error
	win.h, _, err = user32.NewProc("CreateWindowExW").Call(8, ptr(name), ptr(t), style, byDefault, byDefault, ow, oh, 0, 0, 0, 0) // 8: above the browser, where Fragor is
	if win.h == 0 {
		return win, errors.New("no window: " + err.Error())
	}
	closing.Store(false)
	newSize.Store(0)
	return win, nil
}

func (w window) outer(x, y int) (uintptr, uintptr) {
	r := &rectT{0, 0, int32(x), int32(y)}
	if p := user32.NewProc("AdjustWindowRectExForDpi"); p.Find() == nil {
		_, _, _ = p.Call(ptr(r), w.style, 0, 8, uintptr(scale()*96))
	} else {
		_, _, _ = user32.NewProc("AdjustWindowRectEx").Call(ptr(r), w.style, 0, 8)
	}
	return uintptr(r.R - r.L), uintptr(r.B - r.T)
}

func (w window) handle() uintptr { return w.h }
func (w window) front() {
	_, _, _ = user32.NewProc("ShowWindow").Call(w.h, 9)
	_, _, _ = user32.NewProc("SetForegroundWindow").Call(w.h)
}

// scalesItself: plugins made with JUCE look at the screen themselves, whatever the host tells them.
func (w window) scalesItself() bool {
	kid, _, _ := user32.NewProc("GetWindow").Call(w.h, 5)
	b := make([]uint16, 64)
	_, _, _ = user32.NewProc("GetClassNameW").Call(kid, ptr(&b[0]), uintptr(len(b)))
	return strings.HasPrefix(syscall.UTF16ToString(b), "JUCE")
}
func (w window) close() { _, _, _ = user32.NewProc("DestroyWindow").Call(w.h) }
func (w window) resize(x, y int) {
	ow, oh := w.outer(x, y)
	_, _, _ = user32.NewProc("SetWindowPos").Call(w.h, 0, 0, 0, ow, oh, 2|4|16)
	newSize.Store(0) // the plugin knows this one
}
func (w window) resized() (int, int, bool) {
	s := newSize.Swap(0)
	return int(s >> 32), int(uint32(s)), s != 0
}
func (w window) wantsToClose() bool { return closing.Swap(false) }

func windowMessages() {
	m := &msgT{}
	for range 200 {
		if r, _, _ := peek.Call(ptr(m), 0, 0, 0, 1); r == 0 {
			return
		}
		_, _, _ = transl.Call(ptr(m))
		_, _, _ = dispatch.Call(ptr(m))
	}
}

func watchFiles()                   {}
func pollFiles(func(int32, uint32)) {}
func watch(int32)                   {}
func unwatch(int32)                 {}
