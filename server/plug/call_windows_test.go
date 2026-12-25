package plug

import (
	"math"
	"os"
	"runtime"
	"syscall"
	"testing"
)

// Doubles really arrive as doubles: these functions of Windows take two and compare them.
func TestDoubles(t *testing.T) {
	p := syscall.NewLazyDLL("ucrtbase.dll").NewProc("_dpcomp")
	if err := p.Find(); err != nil {
		t.Skip(err)
	}
	bits := func(x float64) uintptr { return uintptr(math.Float64bits(x)) }
	for _, x := range []struct{ a, b, want float64 }{{1.5, 2.5, 1}, {2.5, 2.5, 2}, {-3, -4, 4}} {
		if r := call(p.Addr(), bits(x.a), bits(x.b)); float64(r&7) != x.want {
			t.Errorf("%v and %v: %d", x.a, x.b, r)
		}
	}
}

func textFunc(_, _, _, to, n uintptr) uintptr { return someText(to, n) } // the double takes a place of its own

// The window a plugin draws in. It shows on the screen for a moment, so it only runs when asked for.
func TestWindow(t *testing.T) {
	if os.Getenv("FRAGOR_TEST_WINDOW") == "" {
		t.Skip("set FRAGOR_TEST_WINDOW=1")
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	sharp()
	one := scale()
	w, err := newWindow("Fragor test", 300, 120, true)
	if err != nil {
		t.Fatal(err)
	}
	size := func() (int32, int32) {
		r := &rectT{}
		_, _, _ = user32.NewProc("GetClientRect").Call(w.h, ptr(r))
		return r.R, r.B
	}
	w.front()
	windowMessages()
	if a, b := size(); a != 300 || b != 120 {
		t.Error("the inside is ", a, b)
	}
	newSize.Store(0)
	w.resize(400, 200)
	windowMessages()
	if a, b := size(); a != 400 || b != 200 {
		t.Error("after a wish of the plugin: ", a, b)
	}
	if _, _, ok := w.resized(); ok {
		t.Error("the plugin is told what it asked for itself")
	}
	ow, oh := w.outer(500, 260) // as the user would, by its edge
	_, _, _ = user32.NewProc("SetWindowPos").Call(w.h, 0, 0, 0, ow, oh, 2|4|16)
	windowMessages()
	if a, b, ok := w.resized(); !ok || a != 500 || b != 260 {
		t.Error("the plugin is not told of a new size", a, b, ok)
	}
	_, _, _ = user32.NewProc("PostMessageW").Call(w.h, 0x10, 0, 0)
	windowMessages()
	if !w.wantsToClose() || w.wantsToClose() {
		t.Error("closing is not noticed, or twice")
	}
	w.close()
	if scale() != one {
		t.Error("the scale changed from ", one, " to ", scale())
	}
}
