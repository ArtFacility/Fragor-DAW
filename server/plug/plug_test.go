package plug

import (
	"bytes"
	"math"
	"os"
	"runtime"
	"strings"
	"testing"
	"time"
	"unsafe"
)

// A small synth made of Go functions with the face of a CLAP plugin: a sine per key, one knob for its loudness.
type fake struct {
	desc    descript
	feats   [3]uintptr
	plug    pluginT
	keys    map[int]float64
	phase   map[int]float64
	gain    float64
	rate    float64
	threads []string // which thread each call came on, where that matters
	resets  int
	out     []byte
	timer   uint32
	ticks   int
	main    int
	midi    bool
}

func someText(to, n uintptr) uintptr {
	copy(unsafe.Slice(at[byte](to), int(n)), "some\x00")
	return 1
}

func (f *fake) on(what string) {
	h := one.host
	ext := at[[2]uintptr](call(h.GetExt, ptr(h), ptr(cstr("clap.thread-check"))))
	switch {
	case yes(call(ext[0], ptr(h))):
		what += " main"
	case yes(call(ext[1], ptr(h))):
		what += " audio"
	default:
		what += " neither"
	}
	if len(f.threads) == 0 || f.threads[len(f.threads)-1] != what {
		f.threads = append(f.threads, what)
	}
}

func (f *fake) event(e uintptr) {
	switch h := at[headerT](e); h.Type {
	case evNoteOn, evNoteOff:
		n := at[noteT](e)
		if h.Type == evNoteOn {
			f.keys[int(n.Key)] = n.Velocity
			f.phase[int(n.Key)] = 0
		} else {
			delete(f.keys, int(n.Key))
		}
	case evMidi:
		n := at[midiT](e)
		if n.Data[0] == 0x90 {
			f.keys[int(n.Data[1])] = float64(n.Data[2]) / 127
			f.phase[int(n.Data[1])] = 0
		} else {
			delete(f.keys, int(n.Data[1]))
		}
	case evParam:
		if p := at[paramT](e); p.Param == 7 {
			f.gain = p.Value
		}
	}
}

func (f *fake) factory() (*factory, uintptr) {
	for i, s := range []string{"instrument", "stereo"} {
		f.feats[i] = ptr(cstr(s))
	}
	f.keys, f.phase, f.gain, f.rate = map[int]float64{}, map[int]float64{}, 0.5, 48000
	f.desc = descript{Ver: version3{1, 2, 0}, ID: ptr(cstr("test.sine")), Name: ptr(cstr("Sine")), Vendor: ptr(cstr("Nobody")), Version: ptr(cstr("1.0")), Feat: ptr(&f.feats[0])}
	fn := func(g func()) uintptr { return callback(func(uintptr) uintptr { g(); return 1 }) }
	params := table(func(uintptr) uintptr { return 2 }, func(_, i, to uintptr) uintptr {
		d := at[paramInfoT](to)
		*d = paramInfoT{ID: 7 + uint32(i), Min: 0, Max: 1, Def: 0.5}
		copy(d.Name[:], "Gain")
		copy(d.Module[:], "Out")
		if i == 1 {
			d.Flags = paramHidden
		}
		return 1
	}, func(_, _, v uintptr) uintptr { *at[float64](v) = f.gain; return 1 }, textFunc, func(uintptr) uintptr { return 0 }, func(_, in, _ uintptr) uintptr {
		f.on("flush")
		l := at[inEventsT](in)
		for i := range uintptr(uint32(call(l.Size, in))) {
			f.event(call(l.Get, in, i))
		}
		return 0
	})
	state := table(func(_, s uintptr) uintptr {
		b := []byte("gain:")
		b = append(b, byte(math.Round(f.gain*200)))
		for len(b) > 0 {
			n := int(call(at[streamT](s).Do, s, ptr(&b[0]), 2)) // in small bites
			b = b[min(n, len(b)):]
			if n < 2 {
				return 0
			}
		}
		return 1
	}, func(_, s uintptr) uintptr {
		got, b := []byte{}, make([]byte, 4)
		for {
			n := int(call(at[streamT](s).Do, s, ptr(&b[0]), 4))
			if n <= 0 {
				break
			}
			got = append(got, b[:n]...)
		}
		if !bytes.HasPrefix(got, []byte("gain:")) {
			return 0
		}
		f.gain = float64(got[5]) / 200
		return 1
	})
	audio := table(func(_, in uintptr) uintptr { return 1 - in&0xff }, func(_, _, _, to uintptr) uintptr {
		*at[audioPortT](to) = audioPortT{Channels: 2}
		return 1
	})
	notes := table(func(_, in uintptr) uintptr { return in & 0xff }, func(_, _, _, to uintptr) uintptr {
		d := uint32(1)
		if f.midi {
			d = 2
		}
		*at[notePortT](to) = notePortT{Dialects: d, Preferred: d}
		return 1
	})
	late := table(func(uintptr) uintptr { return 100 })
	timed := table(func(_, id uintptr) uintptr {
		if uint32(id) == f.timer {
			f.ticks++
		}
		return 0
	})
	exts := map[string]uintptr{"clap.params": params, "clap.state": state, "clap.audio-ports": audio, "clap.note-ports": notes, "clap.latency": late, "clap.timer-support": timed}
	f.plug = pluginT{Desc: ptr(&f.desc), Init: fn(func() {
		f.on("init")
		h := one.host
		t := at[[2]uintptr](call(h.GetExt, ptr(h), ptr(cstr("clap.timer-support"))))
		call(t[0], ptr(h), 10, ptr(&f.timer))
		call(h.Callback, ptr(h))
	}), Destroy: fn(func() {}), Activate: callback(func(_, _, _, _ uintptr) uintptr { f.on("activate"); return 1 }), Deactivate: fn(func() { f.on("deactivate") }), Start: fn(func() { f.on("start") }), Stop: fn(func() { f.on("stop") }),
		Reset: fn(func() { f.resets++; clear(f.keys) }), OnMain: fn(func() { f.on("onmain"); f.main++ }), GetExt: callback(func(_, id uintptr) uintptr { return exts[text(id)] }),
		Process: callback(func(_, pr uintptr) uintptr {
			f.on("process")
			p := at[processT](pr)
			in := ptr(p.InEvents)
			n, next := uintptr(uint32(call(p.InEvents.Size, in))), uintptr(0)
			rows := unsafe.Slice(at[uintptr](p.Out.Data32), 2)
			l, r := unsafe.Slice(at[float32](rows[0]), p.Frames), unsafe.Slice(at[float32](rows[1]), p.Frames)
			for i := range p.Frames {
				for next < n {
					e := call(p.InEvents.Get, in, next)
					if at[headerT](e).Time > i {
						break
					}
					f.event(e)
					next++
				}
				x := 0.0
				for k, v := range f.keys {
					x += v * f.gain * math.Sin(f.phase[k])
					f.phase[k] += 2 * math.Pi * 440 * math.Pow(2, float64(k-69)/12) / f.rate
				}
				l[i], r[i] = float32(x), float32(-x)
			}
			return 1
		})}
	fac := keep(&factory{Count: callback(func(uintptr) uintptr { return 1 }), Descriptor: callback(func(_, _ uintptr) uintptr { return ptr(&f.desc) }), Create: callback(func(_, _, id uintptr) uintptr {
		if text(id) != "test.sine" {
			return 0
		}
		return ptr(&f.plug)
	})})
	return fac, ptr(fac)
}

func TestHost(t *testing.T) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	mainThread = thread()
	for _, midi := range []bool{false, true} {
		f := keep(&fake{midi: midi})
		fac, self := f.factory()
		if l := list(fac, self); len(l) != 1 || l[0].Name != "Sine" || strings.Join(l[0].Features, ",") != "instrument,stereo" {
			t.Fatal(l)
		}
		if _, err := start(fac, self, "no.such"); err == nil {
			t.Fatal("a plugin that is not there opened")
		}
		clear(timers)
		c, err := start(fac, self, "test.sine")
		if err != nil || c.midi != midi {
			t.Fatal(err, c)
		}
		if p := c.Params(); len(p) != 1 || p[0].Name != "Gain" || p[0].Group != "Out" || p[0].Text != "some" || p[0].Value != 0.5 {
			t.Fatal(p)
		}
		// A note is heard from its own sample on, 100 samples early because the plugin says it is that late.
		play := func() []float32 {
			out, err := c.Render([]Note{{T: 0.1, D: 0.2, K: 69, V: 1}}, 0.5, 48000, 120)
			if err != nil || len(out) != 48000 {
				t.Fatal(len(out), err)
			}
			return out
		}
		out := play()
		first, last, top := -1, 0, 0.0
		for i := 0; i < len(out); i += 2 {
			if out[i] != 0 {
				if first < 0 {
					first = i / 2
				}
				last = i / 2
			}
			top = max(top, math.Abs(float64(out[i])))
			if out[i] != -out[i+1] {
				t.Fatal("left and right are mixed up")
			}
		}
		if first != 4800-100+1 || last < 14300-2 || last > 14300 || math.Abs(top-0.5) > 0.01 {
			t.Fatal(first, last, top)
		}
		loud := func() (top float32) {
			for _, x := range play() {
				top = max(top, x)
			}
			return
		}
		// The knob, and giving everything back.
		if c.Set(7, 0.25) != "some" || math.Abs(float64(loud())-0.25) > 0.01 {
			t.Fatal("the knob does nothing")
		}
		b, err := c.State()
		if err != nil || string(b) != "gain:\x32" {
			t.Fatal(b, err)
		}
		c.Set(7, 5) // too much: held at its end
		if x := loud(); math.Abs(float64(x)-1) > 0.01 {
			t.Fatal(x)
		}
		if err := c.Load(b); err != nil || math.Abs(float64(loud())-0.25) > 0.01 {
			t.Fatal("the saved sound is another one", err)
		}
		if c.Load([]byte("rubbish")) == nil {
			t.Fatal("it took rubbish")
		}
		time.Sleep(15 * time.Millisecond)
		c.Idle()
		c.deactivate()
		if f.main == 0 || f.ticks == 0 || f.resets == 0 {
			t.Fatal("it was not called back", f.main, f.ticks, f.resets)
		}
		for _, s := range f.threads {
			w := strings.Fields(s)
			if want := map[string]string{"process": "audio", "start": "audio", "stop": "audio", "flush": "audio"}[w[0]]; want != "" && w[1] != want && !(w[0] == "flush" && w[1] == "main") || want == "" && w[1] != "main" {
				t.Error("on the wrong thread: ", s)
			}
		}
	}
}

func TestNotAPlugin(t *testing.T) {
	f := t.TempDir() + "/x.clap"
	_ = os.WriteFile(f, []byte("no"), 0o600)
	if _, _, err := open(f); err == nil {
		t.Error("it loaded")
	}
}
