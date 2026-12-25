package plug

import (
	"bufio"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"fragor/plugapi"
)

func lock() { runtime.LockOSThread() }

// unit is an open plugin, whatever its format.
type unit interface {
	Params() []Param
	Set(id uint32, v float64) string
	State() ([]byte, error)
	Load([]byte) error
	Render(notes []Note, secs, rate, bpm float64) ([]float32, error)
	CanShow() bool
	Show(title string) error
	Hide()
	Idle()
	now() (shown bool, changed int64)
}

var cur unit // the plugin that is open; a process has one

type (
	Ask    = plugapi.Ask
	Answer = plugapi.Answer
)

// Main talks to Fragor over its input and output until the input ends.
func Main() {
	lock()
	mainThread = thread()
	sharp()
	out := bufio.NewWriter(ownOutput())
	asks := make(chan Ask)
	go func() {
		d := json.NewDecoder(os.Stdin)
		for {
			var a Ask
			if err := d.Decode(&a); err != nil {
				os.Exit(0) // Fragor is gone
			}
			asks <- a
		}
	}()
	idle := time.NewTicker(12 * time.Millisecond)
	for {
		select {
		case a := <-asks:
			r, raw := answer(a)
			r.Bytes = len(raw)
			b, _ := json.Marshal(r)
			_, _ = out.Write(append(b, '\n'))
			_, _ = out.Write(raw)
			if out.Flush() != nil {
				os.Exit(0)
			}
		case <-idle.C:
			if cur != nil {
				cur.Idle()
			}
		}
	}
}

func answer(a Ask) (r Answer, raw []byte) {
	wrong := func(err error) (Answer, []byte) { return Answer{Error: err.Error()}, nil }
	defer func() {
		if cur != nil {
			r.Shown, r.Changed = cur.now()
		}
	}()
	switch a.Do {
	case "scan", "open":
		var found []About
		var make func(id string) (unit, error)
		if strings.EqualFold(filepath.Ext(a.File), ".clap") {
			f, self, err := open(a.File)
			if err != nil {
				return wrong(err)
			}
			found = list(f, self)
			make = func(id string) (unit, error) { return start(f, self, id) }
		} else {
			f, err := openVst(a.File)
			if err != nil {
				return wrong(err)
			}
			found = f.list()
			make = f.start
		}
		if a.Do == "scan" {
			return Answer{Found: found}, nil
		}
		c, err := make(a.ID)
		if err != nil {
			return wrong(err)
		}
		if len(a.State) > 0 {
			if err := c.Load(a.State); err != nil {
				return wrong(err)
			}
		}
		cur = c
		return Answer{Params: c.Params(), Window: c.CanShow()}, nil
	}
	one := cur
	if one == nil {
		return wrong(fmt.Errorf("no plugin is open"))
	}
	switch a.Do {
	case "now":
	case "params":
		r.Params = one.Params()
	case "set":
		r.Text = one.Set(a.Param, a.Value)
	case "render":
		if !(a.Secs > 0 && a.Secs <= 120 && a.Rate >= 8000 && a.Rate <= 192000) || len(a.Notes) > 4000 {
			return wrong(fmt.Errorf("that can't be played"))
		}
		l, err := one.Render(a.Notes, a.Secs, a.Rate, min(300, max(20, a.BPM)))
		if err != nil {
			return wrong(err)
		}
		raw = make([]byte, len(l)*4)
		for i, x := range l {
			b := math.Float32bits(x)
			raw[i*4], raw[i*4+1], raw[i*4+2], raw[i*4+3] = byte(b), byte(b>>8), byte(b>>16), byte(b>>24)
		}
	case "state":
		b, err := one.State()
		if err != nil {
			return wrong(err)
		}
		raw = b
	case "show":
		if err := one.Show(a.Title); err != nil {
			return wrong(err)
		}
	case "hide":
		one.Hide()
	default:
		return wrong(fmt.Errorf("unknown: %s", a.Do))
	}
	r.Window = one.CanShow()
	return r, raw
}
