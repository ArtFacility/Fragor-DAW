package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"
)

// What a song may contain. Guests are strangers' computers, so every value they send is checked against this
// before it is applied. It follows engine/types.ts; the ranges of the knobs come from engine/defs.ts (tools/make-knobs.ts).

//go:embed knobs.json
var knobsJSON []byte

type kind int

const (
	kNum kind = iota
	kStr
	kBool
	kObj
	kList
	kDict
)

type node struct {
	kind   kind
	lo, hi float64          // numbers
	max    int              // letters of a text, entries of a list
	re     *regexp.Regexp   // what a text must look like
	need   map[string]*node // the fields of an object
	opt    map[string]*node // fields that may be missing
	item   *node            // of a list or a dict
	byType map[string]*node // for the knobs of an instrument or effect: which ones its type has
}

var (
	ownIDRe  = regexp.MustCompile(`^[A-Za-z0-9_-]{1,40}$`)
	colorRe  = regexp.MustCompile(`^#[0-9A-Fa-f]{6}$`)
	targetRe = regexp.MustCompile(`^((ch|tr)/[A-Za-z0-9_-]{1,40}|send/[0-9]|master)(/[A-Za-z0-9_-]{1,40}){1,3}$`)
	songNode = makeSong()
)

func n(lo, hi float64) *node { return &node{kind: kNum, lo: lo, hi: hi} }
func text(max int) *node     { return &node{kind: kStr, max: max} }
func like(re *regexp.Regexp) *node {
	return &node{kind: kStr, max: 200, re: re}
}
func listOf(item *node, max int) *node { return &node{kind: kList, item: item, max: max} }

type fields = map[string]*node

func object(need, opt fields) *node { return &node{kind: kObj, need: need, opt: opt} }

// knobsOf gives the knobs of each type, and all of them together for when one is set by its name alone.
func knobsOf(m map[string]map[string][2]float64) (typed map[string]*node, any *node) {
	typed, all := map[string]*node{}, fields{}
	for t, ks := range m {
		f := fields{}
		for k, r := range ks {
			f[k] = n(r[0], r[1])
			if a := all[k]; a == nil {
				all[k] = n(r[0], r[1])
			} else {
				a.lo, a.hi = min(a.lo, r[0]), max(a.hi, r[1])
			}
		}
		typed[t] = object(nil, f)
	}
	for _, x := range typed { // some ready-made sounds carry a knob that only other instruments have; nothing reads it
		for k, a := range all {
			if x.opt[k] == nil {
				x.opt[k] = a
			}
		}
	}
	return typed, object(nil, all)
}

func makeSong() *node {
	var k struct {
		Inst, Fx map[string]map[string][2]float64
	}
	if err := json.Unmarshal(knobsJSON, &k); err != nil {
		panic(err)
	}
	const far = 100000
	id, color, yes, name, vol, pan := like(ownIDRe), like(colorRe), &node{kind: kBool}, text(120), n(0, 1.25), n(-1, 1)
	instT, instP := knobsOf(k.Inst)
	fxT, fxP := knobsOf(k.Fx)
	fx := object(fields{"id": id, "type": text(20), "on": yes, "p": fxP}, fields{"src": id})
	fx.byType = fxT
	fxs := listOf(fx, 32)
	under := object(fields{"type": text(20), "p": instP}, fields{"soft": instP, "label": name, "gain": n(0, 20)}) // no sample: see InstLayer in engine/types.ts
	under.byType = instT
	layer := object(fields{"inst": under, "vol": n(0, 2), "pan": pan, "tune": n(-36, 36)}, fields{"off": yes})
	inst := object(fields{"type": text(20), "p": instP}, fields{"soft": instP, "sample": id, "label": name, "gain": n(0, 20), "cuts": listOf(n(0, 1), 256), "more": listOf(layer, 3)})
	inst.byType = instT
	note := object(fields{"id": id, "t": n(0, 4096), "d": n(0, 4096), "k": n(0, 127), "v": n(0, 1.3)}, fields{"s": yes})
	clip := object(fields{"id": id, "p": id, "t": n(0, far), "l": n(0, 65536), "o": n(0, 65536)}, fields{"k": n(-60, 60), "v": n(0, 4), "mute": yes})
	point := object(fields{"id": id, "x": n(0, 65536), "y": n(0, 1), "c": n(-1, 1)}, nil)
	channel := object(fields{"id": id, "name": name, "color": color, "inst": inst, "vol": vol, "pan": pan, "mute": yes, "solo": yes, "fx": fxs}, fields{"from": id, "cut": n(-1, 1000)})
	pattern := object(fields{"id": id, "name": name, "color": color, "len": n(1, 4096), "notes": {kind: kDict, item: listOf(note, 20000), max: 1000}}, nil)
	track := object(fields{"id": id, "name": name, "color": color, "vol": vol, "pan": pan, "mute": yes, "solo": yes, "fx": fxs, "sends": listOf(n(0, 1.25), 8), "clips": listOf(clip, 5000)}, nil)
	auto := object(fields{"id": id, "target": like(targetRe), "t": n(0, far), "l": n(0, 65536), "pts": listOf(point, 4000)}, nil)
	section := object(fields{"id": id, "name": name, "t": n(0, far), "l": n(0, far)}, nil)
	mark := object(fields{"id": id, "t": n(0, far), "e": text(16), "by": text(40)}, fields{"text": text(200)})
	bus := object(fields{"name": name, "vol": vol, "fx": fxs}, nil)
	return object(fields{"name": name, "project": text(80), "bpm": n(20, 300), "swing": n(0, 1), "key": n(0, 11), "scale": text(40),
		"channels": listOf(channel, 300), "patterns": listOf(pattern, 1000), "tracks": listOf(track, 300), "autos": listOf(auto, 2000), "sections": listOf(section, 500), "sends": listOf(bus, 8), "master": bus},
		fields{"pads": listOf(id, 10), "marks": listOf(mark, 1000)})
}

func odd(where, f string, a ...any) error { return fmt.Errorf("%s: %s", where, fmt.Sprintf(f, a...)) }

// check tells what is wrong with a value, if anything.
func (s *node) check(v any, where string) error {
	switch s.kind {
	case kNum:
		x, ok := v.(float64) // JSON has no infinities
		if slack := (s.hi - s.lo) * 1e-6; !ok || x < s.lo-slack || x > s.hi+slack {
			return odd(where, "%v is not between %v and %v", v, s.lo, s.hi)
		}
	case kStr:
		x, ok := v.(string)
		if !ok || utf8.RuneCountInString(x) > s.max || s.re != nil && !s.re.MatchString(x) || strings.ContainsFunc(x, func(r rune) bool { return r < 32 || r == 127 }) {
			return odd(where, "not a text that fits here")
		}
		if s.re == ownIDRe && slices.Contains([]string{"__proto__", "constructor", "prototype"}, x) {
			return odd(where, "not a name for a thing")
		}
	case kBool:
		if _, ok := v.(bool); !ok {
			return odd(where, "neither yes nor no")
		}
	case kList:
		x, ok := v.([]any)
		if !ok || len(x) > s.max {
			return odd(where, "not a list of at most %d", s.max)
		}
		ids := map[string]bool{}
		for _, y := range x {
			if err := s.item.check(y, where); err != nil {
				return err
			}
			if id := idOf(y); id != "" {
				if ids[id] {
					return odd(where, "two of the same")
				}
				ids[id] = true
			}
		}
	case kDict:
		x, ok := v.(obj)
		if !ok || len(x) > s.max {
			return odd(where, "not a set of lists")
		}
		for k, y := range x {
			if err := like(ownIDRe).check(k, where); err != nil {
				return err
			}
			if err := s.item.check(y, where); err != nil {
				return err
			}
		}
	case kObj:
		x, ok := v.(obj)
		if !ok {
			return odd(where, "not a thing")
		}
		for k := range s.need {
			if _, ok := x[k]; !ok {
				return odd(where, "%s is missing", k)
			}
		}
		for k, y := range x {
			f := s.field(k)
			if s.byType != nil && (k == "p" || k == "soft") {
				if f = s.byType[str(x["type"])]; f == nil {
					return odd(where, "unknown type")
				}
			}
			if f == nil {
				return odd(where, "%.40q does not belong here", k)
			}
			if err := f.check(y, where+"/"+k); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *node) field(k string) *node {
	if f := s.need[k]; f != nil {
		return f
	}
	return s.opt[k]
}

// at follows a path. free: the place may be empty, so it can be deleted.
func (s *node) at(p []string) (x *node, free bool) {
	x = s
	for _, k := range p {
		free = false
		switch x.kind {
		case kObj:
			free = x.need[k] == nil
			x = x.field(k)
		case kDict:
			if like(ownIDRe).check(k, "") != nil {
				return nil, false
			}
			x = x.item
		case kList:
			if !ownIDRe.MatchString(k) {
				return nil, false
			}
			x = x.item
		default:
			return nil, false
		}
		if x == nil {
			return nil, false
		}
	}
	return x, free
}

// checkStep tells whether a step could be part of any song. Who may do it is decided in roles.go.
func checkStep(o Step) error {
	p := o.p
	x, free := songNode.at(p)
	if x == nil {
		return odd(o.Path, "there is no such place")
	}
	up := p[:len(p)-1]
	switch o.Op {
	case "set":
		if keyed(p) || keyed(up) || p[len(p)-1] == "id" && x.kind == kStr { // FM synths have a knob called id
			return odd(o.Path, "cannot be replaced")
		}
		return x.check(o.Value, o.Path)
	case "ins":
		if !keyed(p) {
			return odd(o.Path, "not a list of things")
		}
		return x.item.check(o.Value, o.Path)
	case "del":
		if !keyed(up) && !free {
			return odd(o.Path, "cannot be taken away")
		}
	case "mov":
		if !keyed(up) {
			return odd(o.Path, "cannot be moved")
		}
	case "new", "trim":
		if !isNotes(p) {
			return odd(o.Path, "not a list of notes")
		}
	default:
		return odd(o.Path, "unknown step")
	}
	return nil
}

// checkRoom refuses steps that would make a list longer than Fragor is made for.
func checkRoom(s obj, steps []Step) error {
	more := map[string]int{}
	for _, o := range steps {
		if o.Op == "ins" {
			more[o.Path]++
		}
	}
	for path, k := range more {
		p := strings.Split(path, "/")
		x, _ := songNode.at(p)
		if v, ok, _ := find(s, p); ok && len(list(v))+k > x.max || k > x.max {
			return odd(path, "that is too many: at most %d", x.max)
		}
	}
	return nil
}
