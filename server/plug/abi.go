// Package plug loads audio plugins and plays them. It runs in a process of its own, so that a plugin that crashes takes
// nothing with it. No cgo: the shapes below are those of the CLAP headers (MIT, github.com/free-audio/clap).
package plug

import (
	"sync"
	"unsafe"
)

type (
	version3 [3]uint32
	entry    struct {
		Ver                       version3
		Init, Deinit, GetFactory_ uintptr
	}
	factory  struct{ Count, Descriptor, Create uintptr }
	descript struct {
		Ver                                                                version3
		ID, Name, Vendor, URL, Manual, Support, Version, Description, Feat uintptr
	}
	hostT struct {
		Ver                                       version3
		Data                                      uintptr
		Name, Vendor, URL, Version                *byte
		GetExt, Restart, RequestProcess, Callback uintptr
	}
	pluginT struct {
		Desc, Data                                              uintptr
		Init, Destroy, Activate, Deactivate, Start, Stop, Reset uintptr
		Process, GetExt, OnMain                                 uintptr
	}
	processT struct {
		Steady            int64
		Frames            uint32
		Transport         *transportT
		In, Out           *bufferT
		InCount, OutCount uint32
		InEvents          *inEventsT
		OutEvents         *outEventsT
	}
	bufferT struct {
		Data32, Data64    uintptr
		Channels, Latency uint32
		Constant          uint64
	}
	headerT struct {
		Size, Time  uint32
		Space, Type uint16
		Flags       uint32
	}
	noteT struct {
		H                  headerT
		ID                 int32
		Port, Channel, Key int16
		Velocity           float64
	}
	paramT struct {
		H                  headerT
		Param              uint32
		Cookie             uintptr
		Note               int32
		Port, Channel, Key int16
		Value              float64
	}
	midiT struct {
		H    headerT
		Port uint16
		Data [3]byte
	}
	transportT struct {
		H                                                 headerT
		Flags                                             uint32
		Beats, Seconds                                    int64
		Tempo, TempoInc                                   float64
		LoopBeats0, LoopBeats1, LoopSecs0, LoopSecs1, Bar int64
		BarNumber                                         int32
		Num, Denom                                        uint16
	}
	inEventsT  struct{ Ctx, Size, Get uintptr }
	outEventsT struct{ Ctx, Push uintptr }
	streamT    struct{ Ctx, Do uintptr }
	paramsT    struct{ Count, Info, Value, ToText, FromText, Flush uintptr }
	paramInfoT struct {
		ID, Flags     uint32
		Cookie        uintptr
		Name          [256]byte
		Module        [1024]byte
		Min, Max, Def float64
	}
	stateT     struct{ Save, Load uintptr }
	portsT     struct{ Count, Get uintptr }
	audioPortT struct {
		ID              uint32
		Name            [256]byte
		Flags, Channels uint32
		Type            uintptr
		Pair            uint32
	}
	notePortT struct {
		ID, Dialects, Preferred uint32
		Name                    [256]byte
	}
	guiT struct {
		Supported, Preferred, Create, Destroy, Scale, Size, CanResize, Hints, Adjust, SetSize, Parent, Transient, Title, Show, Hide uintptr
	}
	windowT struct {
		API    *byte
		Handle uintptr
	}
)

const (
	evNoteOn, evNoteOff, evParam, evTransport, evMidi = 0, 1, 5, 9, 10
	paramStepped, paramHidden, paramReadOnly          = 1, 4, 8
)

// at reads memory of a plugin, which Go knows nothing about.
func at[T any](p uintptr) *T { return *(**T)(unsafe.Pointer(&p)) }

func ptr[T any](p *T) uintptr { return uintptr(unsafe.Pointer(p)) }

var (
	kept   []any // what plugins hold on to must not be collected
	keptMu sync.Mutex
)

func keep[T any](p *T) *T {
	keptMu.Lock()
	defer keptMu.Unlock()
	kept = append(kept, p)
	return p
}

func cstr(s string) *byte { b := append([]byte(s), 0); return keep(&b[0]) }

func text(p uintptr) string {
	if p == 0 {
		return ""
	}
	n := 0
	for n < 4096 && *at[byte](p + uintptr(n)) != 0 {
		n++
	}
	return string(unsafe.Slice(at[byte](p), n))
}

func fixed(b []byte) string {
	for i, c := range b {
		if c == 0 {
			return string(b[:i])
		}
	}
	return string(b)
}

func yes(r uintptr) bool { return r&0xff != 0 }

func boolean(b bool) uintptr {
	if b {
		return 1
	}
	return 0
}
