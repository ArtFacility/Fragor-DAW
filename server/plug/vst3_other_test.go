//go:build !windows

package plug

import (
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

// A real plugin, compiled for the test: both halves, the message between them, notes, the knob, the state and the window.
func TestVst3(t *testing.T) {
	if _, err := exec.LookPath("cc"); err != nil {
		t.Skip("no C compiler")
	}
	file := filepath.Join(t.TempDir(), "beep3.so")
	if out, err := exec.Command("cc", "-shared", "-fPIC", "-w", "-o", file, "testdata/beep3.c", "-lm").CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	mainThread = thread()
	f, err := openVst(file)
	if err != nil {
		t.Fatal(err)
	}
	l := f.list()
	if len(l) != 1 || l[0].Name != "Beep 3" || l[0].ID != "465241474f5200010000000000000001" || len(l[0].Features) != 2 || l[0].Features[0] != "instrument" {
		t.Fatal(l)
	}
	if _, err := f.start("46"); err == nil {
		t.Fatal("a plugin that is not there opened")
	}
	u, err := f.start(l[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	c := u.(*vst3)
	if p := c.Params(); len(p) != 1 || p[0].Name != "Gain" || p[0].Text != "50 %" || p[0].Value != 0.5 {
		t.Fatal(p) // the name came with the message
	}
	n := 0
	lent.Range(func(_, _ any) bool { n++; return true })
	if n != 0 {
		t.Error("the message was not let go of")
	}
	loud := func() (top float64) {
		out, err := c.Render([]Note{{T: 0.1, D: 0.2, K: 69, V: 1}}, 0.5, 48000, 120)
		if err != nil || len(out) != 48000 {
			t.Fatal(len(out), err)
		}
		first, last := -1, 0
		for i := 0; i < len(out); i += 2 {
			if out[i] != 0 {
				if first < 0 {
					first = i / 2
				}
				last = i / 2
			}
			top = max(top, math.Abs(float64(out[i])))
			if out[i+1] != out[i]/2 {
				t.Fatal("left and right are mixed up")
			}
		}
		if first != 4800-100+1 || last < 14300-2 || last > 14300 {
			t.Fatal(first, last)
		}
		return
	}
	is := func(want float64) {
		t.Helper()
		if x := loud(); math.Abs(x-want) > 0.01 {
			t.Fatal("as loud as ", x, ", not ", want)
		}
	}
	is(0.5)
	if s := c.Set(3, 0.25); s != "25 %" {
		t.Fatal(s)
	}
	is(0.25)
	b, err := c.State()
	if err != nil {
		t.Fatal(err)
	}
	c.Set(3, 5) // too much: held at its end
	is(1)
	if err := c.Load(b); err != nil || c.Params()[0].Value != 0.25 {
		t.Fatal(err, c.Params())
	}
	is(0.25)
	if c.Load([]byte("rubbish")) == nil || c.Load([]byte("VST3\xff\xff\xff\x7f")) == nil {
		t.Fatal("it took rubbish")
	}
	if os.Getenv("DISPLAY") == "" {
		return
	}
	if !c.CanShow() {
		t.Fatal("no window")
	}
	for range 2 {
		c.Set(3, 0.25)
		_, was := c.now()
		if err := c.Show("Beep 3"); err != nil {
			t.Fatal(err)
		}
		for range 100 {
			time.Sleep(5 * time.Millisecond)
			c.Idle()
		}
		if shown, now := c.now(); !shown || now == was || len(loopTimers) != 0 {
			t.Fatal("what was turned in the window is not known", shown, now, was)
		}
		is(0.125)
		c.Hide()
	}
}
