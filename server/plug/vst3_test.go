package plug

import (
	"testing"
	"unsafe"
)

// The shapes that plugins read and write, as the headers lay them out on 64 bits.
func TestVstShapes(t *testing.T) {
	for _, c := range []struct {
		what      string
		got, want uintptr
	}{
		{"event", unsafe.Sizeof(veventT{}), 48},
		{"note in an event", unsafe.Offsetof(veventT{}.Channel), 24},
		{"velocity", unsafe.Offsetof(veventT{}.F2), 32},
		{"note id", unsafe.Offsetof(veventT{}.ID), 40},
		{"process data", unsafe.Sizeof(vprocT{}), 80},
		{"inputs", unsafe.Offsetof(vprocT{}.In), 24},
		{"bus buffers", unsafe.Sizeof(vbufT{}), 24},
		{"setup", unsafe.Sizeof(setupT{}), 24},
		{"bus", unsafe.Sizeof(busT{}), 276},
		{"knob", unsafe.Sizeof(vparamT{}), 792},
		{"class", unsafe.Sizeof(classT{}), 440},
		{"context", unsafe.Sizeof(contextT{}), 112},
		{"tempo", unsafe.Offsetof(contextT{}.Tempo), 72},
	} {
		if c.got != c.want {
			t.Errorf("%s: %d, want %d", c.what, c.got, c.want)
		}
	}
}
