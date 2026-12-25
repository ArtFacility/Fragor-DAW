package plug

import (
	"bytes"
	"errors"
	"fmt"
	"math"
	"os"
	"sort"
	"sync/atomic"
	"time"
	"unsafe"

	"fragor/plugapi"
)

type (
	About = plugapi.About
	Param = plugapi.Param
	Note  = plugapi.Note
)

const block = 256

// clap is one plugin that is open. Everything here runs on the main thread, except what goes through audio.
type clap struct {
	stage
	p      *pluginT
	self   uintptr
	host   *hostT
	params *paramsT
	state  *stateT
	gui    *guiT
	midi   bool // it knows MIDI, not the notes of CLAP
	rate   float64
	active bool
	clock  int64
	proc   *processT
	trans  *transportT
	in     []uintptr // the events of this block
	hold   []any
	bufs   [][]float32

	wantMain, wantFlush, wantRestart atomic.Bool
}

var (
	one        *clap // the plugin that is open; a process has one
	mainThread int
	vtables    = map[string]uintptr{}
	timers     = map[uint32]*timer{}
	lastTimer  uint32
	callbacks  struct{ getExt, restart, process, main, size, get, push, read, write uintptr }
)

type timer struct {
	every time.Duration
	next  time.Time
}

func table(fns ...any) uintptr {
	t := make([]uintptr, len(fns))
	for i, f := range fns {
		t[i] = callback(f)
	}
	return ptr(keep(&t[0]))
}

func prepare() {
	if callbacks.getExt != 0 {
		return
	}
	on := func(f func(c *clap)) func(uintptr) uintptr {
		return func(uintptr) uintptr {
			if one != nil {
				f(one)
			}
			return 0
		}
	}
	callbacks.getExt = callback(func(_, id uintptr) uintptr { return vtables[text(id)] })
	callbacks.restart = callback(on(func(c *clap) { c.wantRestart.Store(true) }))
	callbacks.process = callback(on(func(*clap) {}))
	callbacks.main = callback(on(func(c *clap) { c.wantMain.Store(true) }))
	callbacks.size = callback(func(uintptr) uintptr { return uintptr(len(one.in)) })
	callbacks.get = callback(func(_, i uintptr) uintptr {
		if n := int(uint32(i)); n < len(one.in) {
			return one.in[n]
		}
		return 0
	})
	callbacks.push = callback(func(_, e uintptr) uintptr {
		if h := at[headerT](e); h.Space == 0 && h.Type == evParam {
			one.changed.Add(1)
		}
		return 1
	})
	callbacks.read = callback(func(s, to, n uintptr) uintptr {
		l := streams[at[streamT](s).Ctx]
		return uintptr(must0(l.Read(unsafe.Slice(at[byte](to), int(n)))))
	})
	callbacks.write = callback(func(s, from, n uintptr) uintptr {
		return uintptr(must0(streams[at[streamT](s).Ctx].Write(unsafe.Slice(at[byte](from), int(n)))))
	})
	vtables["clap.log"] = table(func(_, level, msg uintptr) uintptr {
		fmt.Fprintln(os.Stderr, "plugin:", text(msg))
		return 0
	})
	vtables["clap.thread-check"] = table(func(uintptr) uintptr { return boolean(thread() == mainThread) }, func(uintptr) uintptr { return boolean(one != nil && int64(thread()) == one.audioThread.Load()) })
	vtables["clap.params"] = table(func(_, _ uintptr) uintptr { one.changed.Add(1); return 0 }, func(_, _, _ uintptr) uintptr { return 0 }, on(func(c *clap) { c.wantFlush.Store(true) }))
	vtables["clap.state"] = table(on(func(c *clap) { c.changed.Add(1) }))
	vtables["clap.latency"] = table(on(func(*clap) {}))
	vtables["clap.tail"] = table(on(func(*clap) {}))
	vtables["clap.audio-ports"] = table(func(_, _ uintptr) uintptr { return 0 }, func(_, _ uintptr) uintptr { return 0 })
	vtables["clap.note-ports"] = table(func(uintptr) uintptr { return 3 }, func(_, _ uintptr) uintptr { return 0 })
	vtables["clap.gui"] = table(on(func(*clap) {}), func(_, w, h uintptr) uintptr {
		one.wantW.Store(uint64(uint32(w))<<32 | uint64(uint32(h)))
		return 1
	}, func(uintptr) uintptr { return 0 }, on(func(c *clap) { c.closed.Store(true) }), func(_, _ uintptr) uintptr { one.closed.Store(true); return 0 })
	vtables["clap.timer-support"] = table(func(_, ms, id uintptr) uintptr {
		lastTimer++
		every := time.Duration(max(10, uint32(ms))) * time.Millisecond
		timers[lastTimer] = &timer{every, time.Now().Add(every)}
		*at[uint32](id) = lastTimer
		return 1
	}, func(_, id uintptr) uintptr { delete(timers, uint32(id)); return 1 })
	watchFiles()
}

func must0(n int, _ error) int { return n }

var streams = map[uintptr]*bytes.Buffer{}

// open loads the library and gives its factory.
func open(file string) (*factory, uintptr, error) {
	if mainThread == 0 {
		mainThread = thread()
	}
	sym, err := load(file)
	if err != nil {
		return nil, 0, fmt.Errorf("it can't be loaded: %w", err)
	}
	a := sym("clap_entry")
	if a == 0 {
		return nil, 0, errors.New("there is no CLAP plugin in it")
	}
	return enter(at[entry](a), file)
}

func enter(e *entry, file string) (*factory, uintptr, error) {
	if e.Ver[0] < 1 {
		return nil, 0, errors.New("it was made for an unfinished version of CLAP")
	}
	if !yes(call(e.Init, ptr(cstr(file)))) {
		return nil, 0, errors.New("it refuses to start")
	}
	f := call(e.GetFactory_, ptr(cstr("clap.plugin-factory")))
	if f == 0 {
		return nil, 0, errors.New("it offers no plugins")
	}
	return at[factory](f), f, nil
}

func list(f *factory, self uintptr) []About {
	out := []About{}
	for i := range uintptr(uint32(call(f.Count, self))) {
		p := call(f.Descriptor, self, i)
		if p == 0 {
			continue
		}
		d := at[descript](p)
		a := About{ID: text(d.ID), Name: text(d.Name), Vendor: text(d.Vendor), Version: text(d.Version), Features: []string{}}
		for q := d.Feat; q != 0 && *at[uintptr](q) != 0 && len(a.Features) < 64; q += unsafe.Sizeof(q) {
			a.Features = append(a.Features, text(*at[uintptr](q)))
		}
		out = append(out, a)
	}
	return out
}

func start(f *factory, self uintptr, id string) (*clap, error) {
	prepare()
	h := keep(&hostT{Ver: version3{1, 2, 2}, Name: cstr("Fragor"), Vendor: cstr("Fragor"), URL: cstr(""), Version: cstr("1"), GetExt: callbacks.getExt, Restart: callbacks.restart, RequestProcess: callbacks.process, Callback: callbacks.main})
	c := &clap{host: h, stage: newStage()}
	one = c
	p := call(f.Create, self, ptr(h), ptr(cstr(id)))
	if p == 0 {
		return nil, errors.New("the plugin can't be made")
	}
	c.self, c.p = p, at[pluginT](p)
	if !yes(call(c.p.Init, p)) {
		return nil, errors.New("the plugin refuses to start")
	}
	c.params, c.state, c.gui = extension[paramsT](c, "clap.params"), extension[stateT](c, "clap.state"), extension[guiT](c, "clap.gui")
	if n := extension[portsT](c, "clap.note-ports"); n != nil && uint32(call(n.Count, p, 1)) > 0 {
		i := &notePortT{}
		if yes(call(n.Get, p, 0, 1, ptr(i))) {
			c.midi = i.Dialects&1 == 0 && i.Dialects&2 != 0
		}
	}
	if err := c.wire(); err != nil {
		return nil, err
	}
	go c.audio()
	if r := extension[portsT](c, "clap.render"); r != nil { // the same shape: two functions, the second sets the mode
		call(r.Get, p, 1)
	}
	return c, nil
}

func extension[T any](c *clap, id string) *T {
	p := call(c.p.GetExt, c.self, ptr(cstr(id)))
	if p == 0 {
		return nil
	}
	return at[T](p)
}

// wire makes the buffers for every way in and out of the plugin.
func (c *clap) wire() error {
	side := func(in uintptr) []bufferT {
		var l []bufferT
		if ports := extension[portsT](c, "clap.audio-ports"); ports != nil {
			for i := range uintptr(uint32(call(ports.Count, c.self, in))) {
				a := &audioPortT{}
				if !yes(call(ports.Get, c.self, i, in, ptr(a))) || a.Channels > 64 {
					continue
				}
				rows := make([]uintptr, max(1, a.Channels))
				for j := range rows {
					b := make([]float32, block)
					rows[j] = ptr(keep(&b[0]))
					if in == 0 && i == 0 {
						c.bufs = append(c.bufs, b)
					}
				}
				l = append(l, bufferT{Data32: ptr(keep(&rows[0])), Channels: a.Channels})
			}
		}
		return l
	}
	first := func(l []bufferT) *bufferT {
		if len(l) == 0 {
			return nil
		}
		return keep(&l[0])
	}
	in, out := side(1), side(0)
	if len(c.bufs) == 0 {
		return errors.New("the plugin has no way out for its sound")
	}
	c.trans = keep(&transportT{H: headerT{Size: uint32(unsafe.Sizeof(transportT{})), Type: evTransport}, Tempo: 120, Num: 4, Denom: 4, Flags: 1 | 2 | 4 | 8 | 16})
	c.proc = keep(&processT{Transport: c.trans, In: first(in), Out: first(out), InCount: uint32(len(in)), OutCount: uint32(len(out)), InEvents: keep(&inEventsT{Size: callbacks.size, Get: callbacks.get}), OutEvents: keep(&outEventsT{Push: callbacks.push})})
	return nil
}

func (c *clap) activate(rate float64) error {
	if c.active && c.rate == rate && !c.wantRestart.Load() {
		return nil
	}
	c.deactivate()
	c.wantRestart.Store(false)
	if !callActivate(c.p.Activate, c.self, rate, 1, block) {
		return errors.New("the plugin can't be switched on")
	}
	c.rate, c.active = rate, true
	ok := true
	c.onAudio(c.pump, func() { ok = yes(call(c.p.Start, c.self)) })
	if !ok {
		call(c.p.Deactivate, c.self)
		c.active = false
		return errors.New("the plugin does not start to play")
	}
	return nil
}

func (c *clap) deactivate() {
	if c.active {
		c.onAudio(c.pump, func() { call(c.p.Stop, c.self) })
		call(c.p.Deactivate, c.self)
		c.active = false
	}
}

// step plays one block, on the audio thread. The result is in c.bufs.
func (c *clap) step(n int) bool {
	c.proc.Frames, c.proc.Steady = uint32(n), c.clock
	secs := float64(c.clock) / c.rate
	c.trans.Seconds, c.trans.Beats = int64(secs*(1<<31)), int64(secs*c.trans.Tempo/60*(1<<31))
	for _, b := range c.bufs {
		clear(b)
	}
	r := call(c.p.Process, c.self, ptr(c.proc))
	c.clock += int64(n)
	c.in, c.hold = c.in[:0], c.hold[:0]
	return int32(r) != 0
}

func put[T any](c *clap, e *T) { c.hold = append(c.hold, e); c.in = append(c.in, ptr(e)) }

func (c *clap) press(on bool, key int, v float64, time uint32) {
	if c.midi {
		b := byte(0x80)
		if on {
			b = 0x90
		}
		put(c, &midiT{H: headerT{Size: uint32(unsafe.Sizeof(midiT{})), Time: time, Type: evMidi}, Data: [3]byte{b, byte(key), byte(max(1, math.Round(v*127)))}})
		return
	}
	t := uint16(evNoteOff)
	if on {
		t = evNoteOn
	}
	put(c, &noteT{H: headerT{Size: uint32(unsafe.Sizeof(noteT{})), Time: time, Type: t}, ID: -1, Key: int16(key), Velocity: v})
}

// Render plays notes from silence and gives left and right in turn.
func (c *clap) Render(notes []Note, secs, rate, bpm float64) ([]float32, error) {
	if err := c.activate(rate); err != nil {
		return nil, err
	}
	c.trans.Tempo = bpm
	type ev struct {
		at  int
		on  bool
		key int
		v   float64
	}
	var evs []ev
	late := 0
	if l := extension[portsT](c, "clap.latency"); l != nil {
		late = min(int(uint32(call(l.Count, c.self))), int(rate))
	}
	total := int(secs*rate) + late
	for _, n := range notes {
		a, z := max(0, int(n.T*rate)), int((n.T+n.D)*rate)
		evs = append(evs, ev{a, true, n.K, n.V}, ev{max(a+1, z), false, n.K, 0})
	}
	sort.SliceStable(evs, func(i, j int) bool { return evs[i].at < evs[j].at || evs[i].at == evs[j].at && !evs[i].on && evs[j].on })
	out := make([]float32, 0, total*2)
	ok := true
	c.onAudio(c.pump, func() { call(c.p.Reset, c.self) })
	for range 12 { // what was changed just now may take a few rounds between its threads to arrive
		c.onAudio(c.pump, func() { ok = c.step(block) && ok })
		c.pump()
	}
	c.onAudio(c.pump, func() {
		c.clock = 0
		for pos := 0; pos < total && ok; pos += block {
			n := min(block, total-pos)
			for len(evs) > 0 && evs[0].at < pos+n {
				c.press(evs[0].on, evs[0].key, evs[0].v, uint32(evs[0].at-pos))
				evs = evs[1:]
			}
			ok = c.step(n)
			l, r := c.bufs[0], c.bufs[min(1, len(c.bufs)-1)]
			for i := range n {
				out = append(out, clean(l[i]), clean(r[i]))
			}
		}
	})
	if !ok {
		return nil, errors.New("the plugin stopped with an error")
	}
	return out[late*2:], nil
}

func clean(x float32) float32 {
	if x != x || x > 64 || x < -64 {
		return 0
	}
	return x
}

func (c *clap) flush() {
	if c.params == nil {
		return
	}
	f := func() {
		call(c.params.Flush, c.self, ptr(c.proc.InEvents), ptr(c.proc.OutEvents))
		c.in, c.hold = c.in[:0], c.hold[:0]
	}
	if c.active {
		c.onAudio(c.pump, f)
	} else {
		f()
	}
}

func (c *clap) textOf(id uint32, v float64) string {
	b := make([]byte, 256)
	if !callText(c.params.ToText, c.self, id, v, ptr(&b[0]), uint32(len(b))) {
		return fmt.Sprintf("%.3g", v)
	}
	return fixed(b)
}

// Params lists the knobs that people are meant to turn.
func (c *clap) Params() []Param {
	out := []Param{}
	if c.params == nil {
		return out
	}
	for i := range uintptr(uint32(call(c.params.Count, c.self))) {
		d := &paramInfoT{}
		if !yes(call(c.params.Info, c.self, i, ptr(d))) || d.Flags&(paramHidden|paramReadOnly) != 0 || !(d.Max > d.Min) {
			continue
		}
		p := Param{ID: d.ID, Name: fixed(d.Name[:]), Group: fixed(d.Module[:]), Min: d.Min, Max: d.Max, Default: d.Def, Value: d.Def, Steps: d.Flags&paramStepped != 0}
		v := new(float64)
		if yes(call(c.params.Value, c.self, uintptr(d.ID), ptr(v))) && !math.IsNaN(*v) {
			p.Value = *v
		}
		p.Text = c.textOf(p.ID, p.Value)
		out = append(out, p)
	}
	return out
}

// Set turns a knob and says how the plugin writes the new value.
func (c *clap) Set(id uint32, v float64) string {
	if c.params == nil {
		return ""
	}
	for i := range uintptr(uint32(call(c.params.Count, c.self))) {
		d := &paramInfoT{}
		if yes(call(c.params.Info, c.self, i, ptr(d))) && d.ID == id {
			v = min(d.Max, max(d.Min, v))
			put(c, &paramT{H: headerT{Size: uint32(unsafe.Sizeof(paramT{})), Type: evParam}, Param: id, Cookie: d.Cookie, Note: -1, Port: -1, Channel: -1, Key: -1, Value: v})
			c.flush()
			return c.textOf(id, v)
		}
	}
	return ""
}

func (c *clap) stream(b *bytes.Buffer, do uintptr) (uintptr, func()) {
	id := uintptr(len(kept) + 1)
	streams[id] = b
	s := &streamT{id, do}
	c.hold = append(c.hold, s)
	return ptr(s), func() { delete(streams, id) }
}

// State is everything about the sound, in the plugin's own words.
func (c *clap) State() ([]byte, error) {
	if c.state == nil {
		return nil, nil
	}
	b := &bytes.Buffer{}
	s, done := c.stream(b, callbacks.write)
	defer done()
	if !yes(call(c.state.Save, c.self, s)) {
		return nil, errors.New("the plugin can't save its sound")
	}
	return b.Bytes(), nil
}

// Load gives it back.
func (c *clap) Load(b []byte) error {
	if c.state == nil {
		return errors.New("the plugin can't load a sound")
	}
	s, done := c.stream(bytes.NewBuffer(b), callbacks.read)
	defer done()
	if !yes(call(c.state.Load, c.self, s)) {
		return errors.New("the plugin does not take the saved sound")
	}
	return nil
}

// ---- The plugin's own window ----

// CanShow tells whether there is one to show here.
func (c *clap) CanShow() bool {
	return c.gui != nil && windowAPI() != "" && yes(call(c.gui.Supported, c.self, ptr(cstr(windowAPI())), 0))
}

// Show opens the window, or brings it back.
func (c *clap) Show(title string) error {
	if c.shown {
		c.win.front()
		return nil
	}
	if !c.CanShow() {
		return errors.New("the plugin has no window that opens here")
	}
	if !yes(call(c.gui.Create, c.self, ptr(cstr(windowAPI())), 0)) {
		return errors.New("the plugin's window does not open")
	}
	if s := scale(); s != 1 {
		callScale(c.gui.Scale, c.self, s)
	}
	size := &[2]uint32{640, 480}
	call(c.gui.Size, c.self, ptr(&size[0]), ptr(&size[1]))
	var err error
	if c.win, err = newWindow(title, int(size[0]), int(size[1]), yes(call(c.gui.CanResize, c.self))); err != nil {
		call(c.gui.Destroy, c.self)
		return err
	}
	w := keep(&windowT{cstr(windowAPI()), c.win.handle()})
	if !yes(call(c.gui.Parent, c.self, ptr(w))) {
		c.shown = true
		c.Hide()
		return errors.New("the plugin's window does not open")
	}
	if scale() != 1 && c.win.scalesItself() { // it would count the scale of the screen twice
		callScale(c.gui.Scale, c.self, 1)
		if call(c.gui.Size, c.self, ptr(&size[0]), ptr(&size[1])); size[0] > 0 {
			c.win.resize(int(size[0]), int(size[1]))
		}
		c.wantW.Store(0)
	}
	call(c.gui.Show, c.self)
	c.win.front()
	c.shown = true
	c.closed.Store(false)
	return nil
}

// Hide closes the window; the sound stays.
func (c *clap) Hide() {
	if !c.shown {
		return
	}
	c.shown = false
	call(c.gui.Hide, c.self)
	call(c.gui.Destroy, c.self)
	c.win.close()
}

// pump does what a plugin asked for to be done on the main thread.
func (c *clap) pump() {
	windowMessages()
	pollFiles(func(fd int32, flags uint32) {
		if e := extension[struct{ On uintptr }](c, "clap.posix-fd-support"); e != nil {
			call(e.On, c.self, uintptr(fd), uintptr(flags))
		}
	})
	now := time.Now()
	for id, t := range timers {
		if now.After(t.next) {
			t.next = now.Add(t.every)
			if e := extension[struct{ On uintptr }](c, "clap.timer-support"); e != nil {
				call(e.On, c.self, uintptr(id))
			}
		}
	}
	if c.wantMain.Swap(false) {
		call(c.p.OnMain, c.self)
	}
	if c.shown {
		if s := c.wantW.Swap(0); s != 0 {
			c.win.resize(int(s>>32), int(uint32(s)))
		}
		if w, h, ok := c.win.resized(); ok {
			call(c.gui.SetSize, c.self, uintptr(w), uintptr(h))
		}
	}
}

// Idle keeps an open plugin alive while nothing is asked of it. With its window open it also plays silence: many
// plugins take what is done in their window over only while they play.
func (c *clap) Idle() {
	c.pump()
	if c.shown && (c.closed.Swap(false) || c.win.wantsToClose()) {
		c.Hide()
	}
	if c.wantFlush.Swap(false) {
		c.flush()
		c.changed.Add(1)
	}
	if c.shown && c.activate(max(c.rate, 44100)) == nil {
		c.onAudio(c.pump, func() { c.step(block) })
	}
}
