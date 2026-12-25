package plug

import (
	"bytes"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf16"
	"unsafe"
)

// VST3 plugins. Their interfaces are tables of functions, like those of COM; the numbers and shapes are those of
// Steinberg's headers (MIT, github.com/steinbergmedia/vst3_pluginterfaces). A plugin has two halves, the component that
// plays and the controller that shows, which may be one object or two.

type tuid [16]byte

// id writes the four words of an interface down as plugins on this system do.
func id(a, b, c, d uint32) (t tuid) {
	binary.BigEndian.PutUint32(t[8:], c)
	binary.BigEndian.PutUint32(t[12:], d)
	if interfaces {
		binary.LittleEndian.PutUint32(t[0:], a)
		binary.LittleEndian.PutUint16(t[4:], uint16(b>>16))
		binary.LittleEndian.PutUint16(t[6:], uint16(b))
	} else {
		binary.BigEndian.PutUint32(t[0:], a)
		binary.BigEndian.PutUint32(t[4:], b)
	}
	return t
}

// other turns an id into reading order and back, so that a song names a plugin the same on every system.
func (t tuid) other() tuid {
	if interfaces {
		t[0], t[1], t[2], t[3], t[4], t[5], t[6], t[7] = t[3], t[2], t[1], t[0], t[5], t[4], t[7], t[6]
	}
	return t
}

var (
	iUnknown      = id(0x00000000, 0x00000000, 0xC0000000, 0x00000046)
	iFactory2     = id(0x0007B650, 0xF24B4C0B, 0xA464EDB9, 0xF00B2ABB)
	iFactory3     = id(0x4555A2AB, 0xC1234E57, 0x9B122910, 0x36878931)
	iComponent    = id(0xE831FF31, 0xF2D54301, 0x928EBBEE, 0x25697802)
	iProcessor    = id(0x42043F99, 0xB7DA453C, 0xA569E79D, 0x9AAEC33D)
	iController   = id(0xDCD7BBE3, 0x7742448D, 0xA874AACC, 0x979C759E)
	iHost         = id(0x58E595CC, 0xDB2D4969, 0x8B6AAF8C, 0x36A664E5)
	iHandler      = id(0x93A0BEA3, 0x0BD045DB, 0x8E890B0C, 0xC1E46AC6)
	iConnection   = id(0x70A4156F, 0x6E6E4026, 0x989148BF, 0xAA60D8D1)
	iMessage      = id(0x936F033B, 0xC6C047DB, 0xBB0882F8, 0x13C1E613)
	iAttributes   = id(0x1E5F0AEB, 0xCC7F4533, 0xA2544011, 0x38AD5EE4)
	iChanges      = id(0xA4779663, 0x0BB64A56, 0xB44384A8, 0x466FEB9D)
	iQueue        = id(0x01263A18, 0xED074F6F, 0x98C9D356, 0x4686F9BA)
	iEvents       = id(0x3A2C4214, 0x346349FE, 0xB2C4F397, 0xB9695A44)
	iStream       = id(0xC3BF6EA2, 0x30994752, 0x9B6BF990, 0x1EE33E9B)
	iFrame        = id(0x367FAF01, 0xAFA94693, 0x8D4DA2A0, 0xED0882A3)
	iContentScale = id(0x65ED9690, 0x8AC44525, 0x8AADEF7A, 0x72EA703F)
	iRunLoop      = id(0x18C35366, 0x97764F1A, 0x9C5B8385, 0x7A871389)
)

// Places in the tables. The first three of every table are query, addRef and release.
const (
	facCount, facInfo, facCreate, facInfo2, facContext                                                     = 4, 5, 6, 7, 9
	comInit, comControllerID, comBusCount, comBusInfo, comActivateBus, comActive, comSetState, comGetState = 3, 5, 7, 8, 10, 11, 12, 13
	proArrange, proLatency, proSetup, proProcessing, proProcess                                            = 3, 6, 7, 8, 9
	conInit, conComponentState, conSetState, conGetState, conCount, conInfo, conString                     = 3, 5, 6, 7, 8, 9, 10
	conGet, conSet, conHandler, conView                                                                    = 14, 15, 16, 17
	viewSupported, viewAttached, viewRemoved, viewSize, viewOnSize, viewFrame, viewCanResize, viewFit      = 3, 4, 5, 9, 10, 12, 13, 14
)

type (
	classT struct {
		CID         tuid
		Cardinality int32
		Category    [32]byte
		Name        [64]byte
		Flags       uint32 // from here on only in the second version
		Sub         [128]byte
		Vendor      [64]byte
		Version     [64]byte
		SDK         [64]byte
	}
	busT struct {
		Media, Dir, Channels int32
		Name                 [128]uint16
		Kind                 int32
		Flags                uint32
	}
	setupT struct {
		Mode, Size, Most int32
		Rate             float64
	}
	vbufT struct {
		Channels int32
		Silent   uint64
		Rows     uintptr
	}
	vprocT struct {
		Mode, Size, Frames, InCount, OutCount                   int32
		In, Out                                                 *vbufT
		InChanges, OutChanges, InEvents, OutEvents, ProcContext uintptr
	}
	contextT struct {
		State                             uint32
		Rate                              float64
		Samples, System, Running          int64
		Music, Bar, Cycle0, Cycle1, Tempo float64
		Num, Denom                        int32
		Chord                             [4]byte
		Smpte                             int32
		FrameRate                         [2]uint32
		ToClock                           int32
	}
	veventT struct {
		Bus, Offset int32
		PPQ         float64
		Flags, Type uint16
		_           [4]byte // what follows starts at 24
		Channel     int16   // from here on a note; the place is as large as the largest kind of event
		Key         int16
		F1, F2      float32 // on: tuning and velocity. off: velocity and then the id
		Length, ID  int32
	}
	vparamT struct {
		ID                  uint32
		Title, Short, Units [128]uint16
		Steps               int32
		Def                 float64
		Unit, Flags         int32
	}
)

// comObj is an object of ours that plugins call. Its first word is the table, as theirs.
type comObj struct {
	table uintptr
	is    []tuid
	also  map[tuid]*comObj
	data  any
	refs  atomic.Int32 // counted only for what a plugin asked us to make; the rest lives as long as the process
}

// lent holds what plugins asked us to make, until they let go of it.
var lent sync.Map

func lend(o *comObj) uintptr {
	o.refs.Store(1)
	lent.Store(ptr(o), o)
	return ptr(o)
}

const (
	notHere = uintptr(0x80004002)
	failed  = uintptr(1)
)

var (
	vst     *vst3 // the one that is open
	basics  [3]uintptr
	tablesV map[string]uintptr
)

func objOf(p uintptr) *comObj { return at[comObj](p) }

func object(table string, data any, is ...tuid) *comObj {
	return keep(&comObj{table: tablesV[table], is: append(is, iUnknown), data: data})
}

// vtable makes a table; its first three functions are the same for every object.
func vtable(fns ...any) uintptr {
	t := append([]uintptr{}, basics[:]...)
	for _, f := range fns {
		if p, ok := f.(uintptr); ok {
			t = append(t, p)
		} else {
			t = append(t, callback(f))
		}
	}
	return ptr(keep(&t[0]))
}

func prepareVst() {
	if tablesV != nil {
		return
	}
	// Something was turned in the plugin's window, or let go. The value is in a register that can't be read here, but
	// the controller knows it, at the latest when it is let go.
	turned := func(_, id uintptr) uintptr {
		if vst != nil {
			vst.edited(uint32(id), callGet(vst.con.fn(conGet), vst.con.p, uint32(id)))
			vst.changed.Add(1)
		}
		return 0
	}
	basics = [3]uintptr{callback(func(self, iid, to uintptr) uintptr {
		o, want := objOf(self), *at[tuid](iid)
		*at[uintptr](to) = 0
		for _, i := range o.is {
			if i == want {
				*at[uintptr](to) = self
				if o.refs.Load() > 0 {
					o.refs.Add(1)
				}
				return 0
			}
		}
		if a := o.also[want]; a != nil {
			*at[uintptr](to) = ptr(a)
			return 0
		}
		return notHere
	}), callback(func(self uintptr) uintptr {
		if o := objOf(self); o.refs.Load() > 0 {
			return uintptr(o.refs.Add(1))
		}
		return 2
	}), callback(func(self uintptr) uintptr {
		o := objOf(self)
		if o.refs.Load() == 0 {
			return 1
		}
		n := o.refs.Add(-1)
		if n == 0 {
			lent.Delete(self)
		}
		return uintptr(n)
	})}
	tablesV = map[string]uintptr{
		"host": vtable(func(_, to uintptr) uintptr {
			copy(unsafe.Slice(at[uint16](to), 128), append(utf16.Encode([]rune("Fragor")), 0))
			return 0
		}, func(_, _, iid, to uintptr) uintptr {
			*at[uintptr](to) = 0
			switch *at[tuid](iid) {
			case iMessage:
				*at[uintptr](to) = lend(newMessage())
			case iAttributes:
				*at[uintptr](to) = lend(newAttributes())
			default:
				return notHere
			}
			return 0
		}),
		"handler": vtable(func(_, _ uintptr) uintptr { return 0 }, turned, turned, func(_, flags uintptr) uintptr {
			if vst != nil {
				if flags&(1|2|8) != 0 {
					vst.wantRestart.Store(true)
				}
				vst.changed.Add(1)
			}
			return 0
		}),
		"message": vtable(func(self uintptr) uintptr { return ptr(&objOf(self).data.(*message).id[0]) }, func(self, id uintptr) uintptr {
			objOf(self).data.(*message).id = append([]byte(text(id)), 0)
			return 0
		}, func(self uintptr) uintptr { return ptr(objOf(self).data.(*message).attr) }),
		"attributes": vtable(attributes()...),
		"stream": vtable(func(self, to, n, got uintptr) uintptr {
			s := objOf(self).data.(*vstream)
			k := 0
			if c := int(int32(n)); c > 0 && s.pos < len(s.b) {
				k = copy(unsafe.Slice(at[byte](to), c), s.b[s.pos:])
			}
			s.pos += k
			if got != 0 {
				*at[int32](got) = int32(k)
			}
			return 0
		}, func(self, from, n, got uintptr) uintptr {
			s, c := objOf(self).data.(*vstream), int(int32(n))
			if c > 0 && s.pos+c < 1<<28 {
				if s.pos+c > len(s.b) {
					s.b = append(s.b, make([]byte, s.pos+c-len(s.b))...)
				}
				copy(s.b[s.pos:], unsafe.Slice(at[byte](from), c))
				s.pos += c
			}
			if got != 0 {
				*at[int32](got) = int32(c)
			}
			return 0
		}, func(self, pos, mode, got uintptr) uintptr {
			s, p := objOf(self).data.(*vstream), int(int64(pos))
			switch int32(mode) {
			case 1:
				p += s.pos
			case 2:
				p += len(s.b)
			}
			if p < 0 || p > 1<<28 {
				return failed
			}
			s.pos = p
			if got != 0 {
				*at[int64](got) = int64(p)
			}
			return 0
		}, func(self, got uintptr) uintptr {
			*at[int64](got) = int64(objOf(self).data.(*vstream).pos)
			return 0
		}),
		"events": vtable(func(uintptr) uintptr { return uintptr(len(vst.events)) }, func(_, i, to uintptr) uintptr {
			if n := int(int32(i)); n >= 0 && n < len(vst.events) {
				*at[veventT](to) = vst.events[n]
				return 0
			}
			return failed
		}, func(_, _ uintptr) uintptr { return failed }),
		"no events": vtable(func(uintptr) uintptr { return 0 }, func(_, _, _ uintptr) uintptr { return failed }, func(_, _ uintptr) uintptr { return 0 }),
		"changes": vtable(func(uintptr) uintptr { return uintptr(len(vst.turned)) }, func(_, i uintptr) uintptr {
			if n := int(int32(i)); n >= 0 && n < len(vst.turned) {
				return ptr(vst.turned[n])
			}
			return 0
		}, func(_, _, _ uintptr) uintptr { return 0 }),
		"no changes": vtable(func(uintptr) uintptr { return 0 }, func(_, _ uintptr) uintptr { return 0 }, func(_, _, index uintptr) uintptr {
			*at[int32](index) = 0
			return ptr(vst.sink)
		}),
		"queue": vtable(func(self uintptr) uintptr { return uintptr(objOf(self).data.(point).id) }, func(uintptr) uintptr { return 1 }, func(self, _, offset, v uintptr) uintptr {
			*at[int32](offset), *at[float64](v) = 0, objOf(self).data.(point).v
			return 0
		}, addPoint()),
		"frame": vtable(func(_, _, size uintptr) uintptr {
			r := at[rect4](size)
			vst.wantW.Store(uint64(uint32(r[2]-r[0]))<<32 | uint64(uint32(r[3]-r[1])))
			return 0
		}),
		"loop": vtable(func(_, h, fd uintptr) uintptr {
			theirs{h}.do(1) // held until it is taken back
			loopFiles[int32(fd)] = h
			watch(int32(fd))
			return 0
		}, func(_, h uintptr) uintptr {
			for fd, x := range loopFiles {
				if x == h {
					delete(loopFiles, fd)
					unwatch(fd)
					theirs{h}.release()
				}
			}
			return 0
		}, func(_, h, ms uintptr) uintptr {
			if loopTimers[h] == nil {
				theirs{h}.do(1)
			}
			every := time.Duration(max(5, min(uint64(ms), 60000))) * time.Millisecond
			loopTimers[h] = &timer{every, time.Now().Add(every)}
			return 0
		}, func(_, h uintptr) uintptr {
			if loopTimers[h] != nil {
				delete(loopTimers, h)
				theirs{h}.release()
			}
			return 0
		}),
	}
}

type (
	point struct {
		id uint32
		v  float64
	}
	rect4   [4]int32
	vstream struct {
		b   []byte
		pos int
	}
	message struct {
		id   []byte
		attr *comObj
	}
)

var (
	loopTimers = map[uintptr]*timer{} // by their handlers
	loopFiles  = map[int32]uintptr{}
)

func newAttributes() *comObj {
	return &comObj{table: tablesV["attributes"], is: []tuid{iAttributes, iUnknown}, data: map[string]any{}}
}

func newMessage() *comObj {
	return &comObj{table: tablesV["message"], is: []tuid{iMessage, iUnknown}, data: &message{[]byte{0}, newAttributes()}}
}

// attributes are what the two halves of a plugin send each other.
func attributes() []any {
	of := func(self uintptr) map[string]any { return objOf(self).data.(map[string]any) }
	no := func(_, _, _ uintptr) uintptr { return failed } // doubles can't be read here, and hardly anybody sends them
	return []any{func(self, k, v uintptr) uintptr { of(self)[text(k)] = int64(v); return 0 }, func(self, k, to uintptr) uintptr {
		v, ok := of(self)[text(k)].(int64)
		if !ok {
			return failed
		}
		*at[int64](to) = v
		return 0
	}, no, no, func(self, k, s uintptr) uintptr {
		l := []uint16{}
		for len(l) < 1<<16 && *at[uint16](s + uintptr(len(l)*2)) != 0 {
			l = append(l, *at[uint16](s + uintptr(len(l)*2)))
		}
		of(self)[text(k)] = append(l, 0)
		return 0
	}, func(self, k, to, n uintptr) uintptr {
		v, ok := of(self)[text(k)].([]uint16)
		if !ok || uint32(n) < 2 {
			return failed
		}
		d := unsafe.Slice(at[uint16](to), int(uint32(n)/2))
		d[copy(d[:len(d)-1], v)] = 0
		return 0
	}, func(self, k, from, n uintptr) uintptr {
		of(self)[text(k)] = new(append([]byte{}, unsafe.Slice(at[byte](from), int(uint32(n)))...))
		return 0
	}, func(self, k, to, n uintptr) uintptr {
		v, ok := of(self)[text(k)].(*[]byte)
		if !ok {
			return failed
		}
		*at[uintptr](to), *at[uint32](n) = uintptr(unsafe.Pointer(unsafe.SliceData(*v))), uint32(len(*v))
		return 0
	}}
}

// theirs is an object of a plugin.
type theirs struct{ p uintptr }

func (o theirs) fn(n int) uintptr {
	return *at[uintptr](*at[uintptr](o.p) + uintptr(n)*unsafe.Sizeof(o.p))
}
func (o theirs) do(n int, args ...uintptr) uintptr {
	return call(o.fn(n), append([]uintptr{o.p}, args...)...)
}
func (o theirs) ok(n int, args ...uintptr) bool { return int32(o.do(n, args...)) == 0 }
func (o theirs) as(i tuid) theirs {
	r := new(uintptr)
	if !o.ok(0, ptr(&i), ptr(r)) {
		return theirs{}
	}
	return theirs{*r}
}
func (o theirs) release() {
	if o.p != 0 {
		o.do(2)
	}
}

type vstFactory struct {
	theirs
	host    *comObj
	classes []classT
}

func openVst(file string) (*vstFactory, error) {
	if mainThread == 0 {
		mainThread = thread()
	}
	get, err := loadVst(file)
	if err != nil {
		return nil, fmt.Errorf("it can't be loaded: %w", err)
	}
	if get == 0 {
		return nil, errors.New("there is no VST3 plugin in it")
	}
	return enterVst(call(get))
}

func enterVst(p uintptr) (*vstFactory, error) {
	if p == 0 {
		return nil, errors.New("it offers no plugins")
	}
	prepareVst()
	f := &vstFactory{theirs: theirs{p}, host: object("host", nil, iHost)}
	f.host.also = map[tuid]*comObj{iRunLoop: object("loop", nil, iRunLoop)}
	if f3 := f.as(iFactory3); f3.p != 0 {
		f3.do(facContext, ptr(f.host))
	}
	f2 := f.as(iFactory2)
	for i := range uintptr(uint32(max(0, int32(f.do(facCount))))) {
		c := &classT{}
		if f2.p == 0 || !f2.ok(facInfo2, i, ptr(c)) {
			if *c = (classT{}); !f.ok(facInfo, i, ptr(c)) {
				continue
			}
			copy(c.Sub[:], "Instrument") // it can't say, so the user decides
		}
		if fixed(c.Category[:]) == "Audio Module Class" {
			f.classes = append(f.classes, *c)
		}
	}
	return f, nil
}

func (f *vstFactory) list() []About {
	out := []About{}
	for _, c := range f.classes {
		t := c.CID.other()
		a := About{ID: hex.EncodeToString(t[:]), Name: fixed(c.Name[:]), Vendor: fixed(c.Vendor[:]), Version: fixed(c.Version[:]), Features: []string{}}
		for _, s := range strings.Split(fixed(c.Sub[:]), "|") {
			if s != "" {
				a.Features = append(a.Features, strings.ToLower(s))
			}
		}
		out = append(out, a)
	}
	return out
}

// vst3 is one VST3 plugin that is open.
type vst3 struct {
	stage
	com, pro, con theirs
	view          theirs
	frame         *comObj
	sink          *comObj
	canShow       bool
	rate          float64
	active        bool
	clock         int64
	proc          *vprocT
	context       *contextT
	bufs          [][]float32
	events        []veventT
	turned        []*comObj // the knobs of this block
	turnedMu      sync.Mutex
	turning       []point
	wantRestart   atomic.Bool
}

func (f *vstFactory) start(id string) (unit, error) {
	raw, err := hex.DecodeString(id)
	if err != nil || len(raw) != 16 {
		return nil, errors.New("the plugin can't be made")
	}
	cid := keep(new(tuid(raw).other()))
	made := func(cid, iid *tuid) theirs {
		r := new(uintptr)
		if !f.ok(facCreate, ptr(cid), ptr(iid), ptr(r)) {
			return theirs{}
		}
		return theirs{*r}
	}
	c := &vst3{stage: newStage()}
	if c.com = made(cid, &iComponent); c.com.p == 0 {
		return nil, errors.New("the plugin can't be made")
	}
	vst = c
	if !c.com.ok(comInit, ptr(f.host)) {
		return nil, errors.New("the plugin refuses to start")
	}
	if c.pro = c.com.as(iProcessor); c.pro.p == 0 {
		return nil, errors.New("the plugin plays nothing")
	}
	if c.con = c.com.as(iController); c.con.p == 0 {
		other := &tuid{}
		if c.com.ok(comControllerID, ptr(other)) {
			if c.con = made(other, &iController); c.con.p != 0 && !c.con.ok(conInit, ptr(f.host)) {
				c.con = theirs{}
			}
		}
		if a := c.com.as(iConnection); c.con.p != 0 && a.p != 0 {
			if b := c.con.as(iConnection); b.p != 0 {
				a.do(3, b.p)
				b.do(3, a.p)
			}
		}
	}
	c.sink = object("queue", point{}, iQueue)
	c.frame = object("frame", nil, iFrame)
	c.frame.also = f.host.also
	if c.con.p != 0 {
		c.con.do(conHandler, ptr(object("handler", nil, iHandler)))
		c.agree()
	}
	if err := c.wire(); err != nil {
		return nil, err
	}
	go c.audio()
	if v := c.newView(); v.p != 0 {
		c.canShow = windowAPI() != "" && v.ok(viewSupported, ptr(cstr(viewType())))
		v.release()
	}
	return c, nil
}

func viewType() string {
	if windowAPI() == "win32" {
		return "HWND"
	}
	return "X11EmbedWindowID"
}

func (c *vst3) newView() theirs {
	if c.con.p == 0 {
		return theirs{}
	}
	return theirs{c.con.do(conView, ptr(cstr("editor")))}
}

// agree tells the half that shows what the half that plays is set to.
func (c *vst3) agree() {
	s := &vstream{}
	if c.com.ok(comGetState, ptr(object("stream", s, iStream))) {
		s.pos = 0
		c.con.do(conComponentState, ptr(object("stream", s, iStream)))
	}
}

func (c *vst3) wire() error {
	const stereo = 3
	out := &[1]uint64{stereo}
	c.pro.do(proArrange, 0, 0, ptr(out), 1)
	side := func(dir uintptr) *vbufT {
		var l []vbufT
		for i := range uintptr(uint32(max(0, int32(c.com.do(comBusCount, 0, dir))))) {
			b := &busT{}
			if !c.com.ok(comBusInfo, 0, dir, i, ptr(b)) {
				b.Channels = 0
			}
			rows := make([]uintptr, max(1, b.Channels))
			for j := range rows {
				x := make([]float32, block)
				rows[j] = ptr(keep(&x[0]))
				if dir == 1 && i == 0 && b.Channels > 0 {
					c.bufs = append(c.bufs, x)
				}
			}
			l = append(l, vbufT{Channels: b.Channels, Rows: ptr(keep(&rows[0]))})
		}
		if dir == 1 {
			c.proc.OutCount = int32(len(l))
		} else {
			c.proc.InCount = int32(len(l))
		}
		if len(l) == 0 {
			return nil
		}
		return keep(&l[0])
	}
	c.context = keep(&contextT{Tempo: 120, Num: 4, Denom: 4, State: 1<<1 | 1<<9 | 1<<10 | 1<<11 | 1<<13 | 1<<17})
	c.proc = keep(&vprocT{Mode: 2, InChanges: ptr(object("changes", nil, iChanges)), OutChanges: ptr(object("no changes", nil, iChanges)), InEvents: ptr(object("events", nil, iEvents)), OutEvents: ptr(object("no events", nil, iEvents)), ProcContext: ptr(c.context)})
	c.proc.In, c.proc.Out = side(0), side(1)
	if len(c.bufs) == 0 {
		return errors.New("the plugin has no way out for its sound")
	}
	c.com.do(comActivateBus, 0, 1, 0, 1)
	if int32(c.com.do(comBusCount, 1, 0)) > 0 {
		c.com.do(comActivateBus, 1, 0, 0, 1)
	}
	return nil
}

func (c *vst3) activate(rate float64) error {
	if c.active && c.rate == rate && !c.wantRestart.Load() {
		return nil
	}
	c.deactivate()
	c.wantRestart.Store(false)
	if !c.pro.ok(proSetup, ptr(&setupT{Mode: 2, Most: block, Rate: rate})) || !c.com.ok(comActive, 1) {
		return errors.New("the plugin can't be switched on")
	}
	c.rate, c.context.Rate, c.active = rate, rate, true
	c.onAudio(c.pump, func() { c.pro.do(proProcessing, 1) }) // some say no to this and play all the same
	return nil
}

func (c *vst3) deactivate() {
	if c.active {
		c.onAudio(c.pump, func() { c.pro.do(proProcessing, 0) })
		c.com.do(comActive, 0)
		c.active = false
	}
}

func (c *vst3) edited(id uint32, v float64) {
	c.turnedMu.Lock()
	defer c.turnedMu.Unlock()
	for i := range c.turning {
		if c.turning[i].id == id {
			c.turning[i].v = v
			return
		}
	}
	c.turning = append(c.turning, point{id, v})
}

// step plays one block, on the audio thread. The result is in c.bufs.
func (c *vst3) step(n int) bool {
	c.turnedMu.Lock()
	c.turned = c.turned[:0]
	for _, p := range c.turning {
		c.turned = append(c.turned, &comObj{table: tablesV["queue"], is: []tuid{iQueue, iUnknown}, data: p})
	}
	c.turning = c.turning[:0]
	c.turnedMu.Unlock()
	beats := float64(c.clock) / c.rate * c.context.Tempo / 60
	c.context.Samples, c.context.Running, c.context.Music, c.context.Bar = c.clock, c.clock, beats, math.Floor(beats/4)*4
	c.proc.Frames = int32(n)
	for _, b := range c.bufs {
		clear(b)
	}
	ok := c.pro.ok(proProcess, ptr(c.proc))
	c.clock += int64(n)
	c.events = c.events[:0]
	return ok
}

// Render plays notes from silence and gives left and right in turn.
func (c *vst3) Render(notes []Note, secs, rate, bpm float64) ([]float32, error) {
	c.deactivate() // which also silences what still sounds
	if err := c.activate(rate); err != nil {
		return nil, err
	}
	c.context.Tempo = bpm
	late := min(int(uint32(c.pro.do(proLatency))), int(rate))
	total := int(secs*rate) + late
	var evs []veventT
	for i, n := range notes {
		a, z := max(0, int(n.T*rate)), int((n.T+n.D)*rate)
		on := veventT{Offset: int32(a), Key: int16(n.K), F2: float32(n.V), ID: int32(i)}
		off := veventT{Offset: int32(max(a+1, z)), Type: 1, Key: int16(n.K), F2: math.Float32frombits(uint32(i))}
		evs = append(evs, on, off)
	}
	sort.SliceStable(evs, func(i, j int) bool {
		a, b := evs[i], evs[j]
		return a.Offset < b.Offset || a.Offset == b.Offset && a.Type > b.Type
	})
	out := make([]float32, 0, total*2)
	ok := true
	for range 12 { // what was changed just now may take a few rounds between its threads to arrive
		c.onAudio(c.pump, func() { ok = c.step(block) && ok })
		c.pump()
	}
	c.onAudio(c.pump, func() {
		c.clock = 0
		for pos := 0; pos < total && ok; pos += block {
			n := min(block, total-pos)
			for len(evs) > 0 && int(evs[0].Offset) < pos+n {
				e := evs[0]
				e.Offset -= int32(pos)
				c.events = append(c.events, e)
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

func wide(b []uint16) string {
	for i, c := range b {
		if c == 0 {
			b = b[:i]
			break
		}
	}
	return string(utf16.Decode(b))
}

func (c *vst3) info(i uintptr) (*vparamT, bool) {
	d := &vparamT{}
	return d, c.con.ok(conInfo, i, ptr(d))
}

func (c *vst3) count() uintptr {
	if c.con.p == 0 {
		return 0
	}
	return uintptr(uint32(max(0, int32(c.con.do(conCount)))))
}

func (c *vst3) textOf(d *vparamT, v float64) string {
	b := &[128]uint16{}
	if callString(c.con.fn(conString), c.con.p, d.ID, v, ptr(b)) != 0 {
		return fmt.Sprintf("%.3g", v)
	}
	s, u := wide(b[:]), wide(d.Units[:])
	if u != "" && !strings.HasSuffix(s, u) {
		s += " " + u
	}
	return s
}

// Params lists the knobs that people are meant to turn. Those with steps count them, the others go from 0 to 1.
func (c *vst3) Params() []Param {
	out := []Param{}
	for i := range c.count() {
		d, ok := c.info(i)
		if !ok || d.Flags&(1<<1|1<<4) != 0 || d.Flags&1 == 0 || strings.HasPrefix(wide(d.Title[:]), "MIDI CC ") {
			continue
		}
		v, top := callGet(c.con.fn(conGet), c.con.p, d.ID), float64(max(1, d.Steps))
		out = append(out, Param{ID: d.ID, Name: wide(d.Title[:]), Max: top, Default: d.Def * top, Value: v * top, Text: c.textOf(d, v), Steps: d.Steps > 0})
	}
	return out
}

// Set turns a knob and says how the plugin writes the new value.
func (c *vst3) Set(id uint32, v float64) string {
	for i := range c.count() {
		if d, ok := c.info(i); ok && d.ID == id {
			v = min(1, max(0, v/float64(max(1, d.Steps))))
			callSet(c.con.fn(conSet), c.con.p, id, v)
			c.edited(id, v)
			if c.activate(max(c.rate, 44100)) == nil { // the half that plays hears of it while it plays
				c.onAudio(c.pump, func() { c.step(block) })
			}
			return c.textOf(d, v)
		}
	}
	return ""
}

// State is everything about the sound: what the one half says, then the other.
func (c *vst3) State() ([]byte, error) {
	a, b := &vstream{}, &vstream{}
	if !c.com.ok(comGetState, ptr(object("stream", a, iStream))) {
		return nil, errors.New("the plugin can't save its sound")
	}
	if c.con.p != 0 {
		c.con.do(conGetState, ptr(object("stream", b, iStream)))
	}
	out := binary.LittleEndian.AppendUint32([]byte("VST3"), uint32(len(a.b)))
	return append(append(out, a.b...), b.b...), nil
}

// Load gives it back.
func (c *vst3) Load(b []byte) error {
	bad := errors.New("the plugin does not take the saved sound")
	if len(b) < 8 || !bytes.HasPrefix(b, []byte("VST3")) {
		return bad
	}
	n := int(binary.LittleEndian.Uint32(b[4:]))
	if n > len(b)-8 {
		return bad
	}
	com, con := b[8:8+n], b[8+n:]
	if !c.com.ok(comSetState, ptr(object("stream", &vstream{b: com}, iStream))) {
		return bad
	}
	if c.con.p != 0 {
		c.con.do(conComponentState, ptr(object("stream", &vstream{b: com}, iStream)))
		if len(con) > 0 {
			c.con.do(conSetState, ptr(object("stream", &vstream{b: con}, iStream)))
		}
	}
	return nil
}

// CanShow tells whether there is a window to show here.
func (c *vst3) CanShow() bool { return c.canShow }

func (c *vst3) sizeOf() (int, int) {
	r := &rect4{}
	c.view.do(viewSize, ptr(r))
	return int(r[2] - r[0]), int(r[3] - r[1])
}

// Show opens the window, or brings it back.
func (c *vst3) Show(title string) error {
	if c.shown {
		c.win.front()
		return nil
	}
	if !c.canShow {
		return errors.New("the plugin has no window that opens here")
	}
	if c.view = c.newView(); c.view.p == 0 {
		return errors.New("the plugin's window does not open")
	}
	c.view.do(viewFrame, ptr(c.frame))
	c.wantW.Store(0)
	w, h := c.sizeOf()
	if w <= 0 || h <= 0 {
		w, h = 640, 480
	}
	var err error
	if c.win, err = newWindow(title, w, h, c.view.ok(viewCanResize)); err != nil {
		c.view.release()
		return err
	}
	c.shown = true
	if !c.view.ok(viewAttached, c.win.handle(), ptr(cstr(viewType()))) {
		c.Hide()
		return errors.New("the plugin's window does not open")
	}
	if s := scale(); s != 1 {
		if c.win.scalesItself() { // it would scale a second time
			s = 1
		}
		if x := c.view.as(iContentScale); x.p != 0 {
			callFloat32(x.fn(3), x.p, float32(s))
			x.release()
		}
	}
	if a, b := c.sizeOf(); a > 0 && b > 0 && (a != w || b != h) {
		c.wantW.CompareAndSwap(0, uint64(a)<<32|uint64(b))
	}
	c.win.front()
	c.closed.Store(false)
	return nil
}

// Hide closes the window; the sound stays.
func (c *vst3) Hide() {
	if !c.shown {
		return
	}
	c.shown = false
	c.view.do(viewFrame, 0)
	c.view.do(viewRemoved)
	c.view.release()
	c.view = theirs{}
	c.win.close()
}

func (c *vst3) pump() {
	windowMessages()
	pollFiles(func(fd int32, _ uint32) {
		if h := loopFiles[fd]; h != 0 {
			theirs{h}.do(3, uintptr(fd))
		}
	})
	now := time.Now()
	for h, t := range loopTimers {
		if now.After(t.next) {
			t.next = now.Add(t.every)
			theirs{h}.do(3)
		}
	}
	if !c.shown || c.view.p == 0 {
		return
	}
	onSize := func(w, h int) { c.view.do(viewOnSize, ptr(&rect4{0, 0, int32(w), int32(h)})) }
	if s := c.wantW.Swap(0); s != 0 {
		w, h := int(s>>32), int(uint32(s))
		c.win.resize(w, h)
		onSize(w, h)
	}
	if w, h, ok := c.win.resized(); ok {
		r := &rect4{0, 0, int32(w), int32(h)}
		c.view.do(viewFit, ptr(r))
		onSize(int(r[2]-r[0]), int(r[3]-r[1]))
	}
}

// Idle keeps an open plugin alive while nothing is asked of it, and hands what was turned in its window to the half
// that plays.
func (c *vst3) Idle() {
	c.pump()
	if c.shown && c.win.wantsToClose() {
		c.Hide()
	}
	c.turnedMu.Lock()
	todo := len(c.turning) > 0
	c.turnedMu.Unlock()
	if (c.shown || todo) && c.activate(max(c.rate, 44100)) == nil {
		c.onAudio(c.pump, func() { c.step(block) })
	}
}
