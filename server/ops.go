package main

import (
	"encoding/json"
	"errors"
	"regexp"
	"slices"
	"sort"
	"strings"
)

// Editing a song together: applying the steps that engine/ops.ts finds, by the same rules (docs/MULTIPLAYER.md, section 3).
// engine/fixtures/ops.json keeps the two alike. What a step may contain is checked in schema.go first.

type obj = map[string]any

// Step is one small change. In JSON it is a list: ["set", path, value], ["del", path], ["ins", list, item, after],
// ["mov", path, after], ["new", list], ["trim", list].
type Step struct {
	Op, Path string
	Value    any
	After    *string // the entry before it; "" for the first place, nil for the last
	p        []string
}

var errStep = errors.New("not a step")

func (s *Step) UnmarshalJSON(b []byte) error {
	var l []any
	if err := json.Unmarshal(b, &l); err != nil {
		return err
	}
	if len(l) < 2 || len(l) > 4 {
		return errStep
	}
	var ok1, ok2, ok3 bool
	s.Op, ok1 = l[0].(string)
	s.Path, ok2 = l[1].(string)
	if !ok1 || !ok2 || len(s.Path) > 400 {
		return errStep
	}
	s.p = strings.Split(s.Path, "/")
	want := map[string][2]int{"set": {3, 3}, "del": {2, 2}, "ins": {3, 4}, "mov": {3, 3}, "new": {2, 2}, "trim": {2, 2}}[s.Op]
	if len(l) < want[0] || len(l) > want[1] {
		return errStep
	}
	after := func(v any) bool { t, ok := v.(string); s.After = &t; return ok }
	switch s.Op {
	case "set", "ins":
		s.Value = l[2]
		if len(l) == 4 && l[3] != nil {
			ok3 = after(l[3])
		} else {
			ok3 = true
		}
		if s.Op == "ins" {
			if x, ok := s.Value.(obj); !ok || str(x["id"]) == "" {
				return errStep
			}
		}
	case "mov":
		ok3 = after(l[2])
	default:
		ok3 = true
	}
	if !ok3 {
		return errStep
	}
	return nil
}

func (s Step) MarshalJSON() ([]byte, error) {
	l := []any{s.Op, s.Path}
	if s.Op == "set" || s.Op == "ins" {
		l = append(l, s.Value)
	}
	if s.After != nil {
		l = append(l, *s.After)
	}
	return json.Marshal(l)
}

func str(v any) string { s, _ := v.(string); return s }
func num(v any) float64 {
	n, _ := v.(float64)
	return n
}
func list(v any) []any { l, _ := v.([]any); return l }
func idOf(v any) string {
	o, _ := v.(obj)
	return str(o["id"])
}

func isNotes(p []string) bool { return len(p) == 4 && p[0] == "patterns" && p[2] == "notes" }

// keyed tells whether a path is a list whose entries have ids.
func keyed(p []string) bool {
	last := ""
	if len(p) > 0 {
		last = p[len(p)-1]
	}
	switch {
	case len(p) == 1:
		return slices.Contains([]string{"channels", "patterns", "tracks", "autos", "sections", "marks"}, p[0])
	case last == "fx":
		return len(p) < 4
	case len(p) == 3:
		return p[0] == "tracks" && last == "clips" || p[0] == "autos" && last == "pts"
	}
	return isNotes(p)
}

var numberRe = regexp.MustCompile(`^\d{1,4}$`)

// place finds an entry by its id, or by its number if the entries have none.
func place(l []any, k string) int {
	for i, x := range l {
		if o, ok := x.(obj); ok && str(o["id"]) == k && k != "" {
			return i
		}
	}
	if numberRe.MatchString(k) {
		n := 0
		for _, c := range k {
			n = n*10 + int(c-'0')
		}
		if n < len(l) {
			if o, ok := l[n].(obj); ok {
				if _, has := o["id"]; has {
					return -1
				}
			}
			return n
		}
	}
	return -1
}

// find follows a path. The third result puts another value in its place.
func find(root any, p []string) (any, bool, func(any)) {
	set := func(any) {}
	for _, k := range p {
		switch n := root.(type) {
		case obj:
			v, ok := n[k]
			if !ok {
				return nil, false, nil
			}
			set = func(x any) { n[k] = x }
			root = v
		case []any:
			i := place(n, k)
			if i < 0 {
				return nil, false, nil
			}
			set = func(x any) { n[i] = x }
			root = n[i]
		default:
			return nil, false, nil
		}
	}
	return root, true, set
}

func has(l []any, id string) bool {
	return slices.ContainsFunc(l, func(x any) bool { return idOf(x) == id })
}
func put(l []any, x any, after *string) []any {
	i := len(l)
	if after != nil {
		if *after == "" {
			i = 0
		} else if j := slices.IndexFunc(l, func(y any) bool { return idOf(y) == *after }); j >= 0 {
			i = j + 1
		}
	}
	return slices.Insert(slices.Clone(l), i, x)
}
func keep(v any, f func(o obj) bool) []any {
	out := []any{}
	for _, x := range list(v) {
		if o, ok := x.(obj); ok && f(o) {
			out = append(out, x)
		}
	}
	return out
}
func eachObj(v any, f func(o obj)) {
	for _, x := range list(v) {
		if o, ok := x.(obj); ok {
			f(o)
		}
	}
}
func keepClips(s obj, f func(c obj) bool) {
	eachObj(s["tracks"], func(t obj) { t["clips"] = keep(t["clips"], f) })
}
func dropAutos(s obj, prefix string) {
	s["autos"] = keep(s["autos"], func(a obj) bool { return !strings.HasPrefix(str(a["target"]), prefix) })
}

// steers tells whether the channel, track or effect that an automation lane points at is there.
func steers(s obj, target string) bool {
	t := strings.Split(target, "/")
	at := []string{map[string]string{"ch": "channels", "tr": "tracks", "send": "sends", "master": "master"}[t[0]]}
	if t = t[1:]; at[0] != "master" {
		if len(t) == 0 || at[0] == "" {
			return false
		}
		at, t = append(at, t[0]), t[1:]
	}
	v, ok, _ := find(s, append(at, "fx"))
	return ok && (len(t) == 0 || t[0] != "fx" || len(t) > 1 && has(list(v), t[1]))
}

// chainOf is what automation calls the chain of effects at a path.
func chainOf(p []string) string {
	switch p[0] {
	case "channels":
		return "ch/" + p[1]
	case "tracks":
		return "tr/" + p[1]
	case "sends":
		return "send/" + p[1]
	}
	return "master"
}

func sortPoints(s obj, p []string) {
	if v, ok, _ := find(s, p[:3]); ok {
		l := list(v)
		sort.SliceStable(l, func(i, j int) bool { return num(l[i].(obj)["x"]) < num(l[j].(obj)["x"]) })
	}
}

// applyStep changes the song in place. A step for something that is not there does nothing.
func applyStep(s obj, o Step) {
	p := o.p
	key, up := p[len(p)-1], p[:len(p)-1]
	switch o.Op {
	case "set":
		v, ok, _ := find(s, up)
		if !ok || keyed(p) {
			return
		}
		switch x := v.(type) {
		case obj:
			x[key] = clone(o.Value)
		case []any:
			if i := place(x, key); i >= 0 && !keyed(up) {
				x[i] = clone(o.Value)
			}
		}
		if p[0] == "autos" && len(p) == 5 && p[2] == "pts" && key == "x" {
			sortPoints(s, p)
		}
	case "del":
		v, ok, set := find(s, up)
		if !ok {
			return
		}
		if !keyed(up) {
			if x, isObj := v.(obj); isObj && !keyed(p) {
				delete(x, key)
			}
			return
		}
		l := list(v)
		if len(up) == 1 && slices.Contains([]string{"channels", "patterns", "tracks"}, up[0]) && len(l) < 2 || !has(l, key) {
			return
		}
		set(keep(l, func(x obj) bool { return str(x["id"]) != key }))
		switch {
		case len(up) == 1 && up[0] == "patterns":
			keepClips(s, func(c obj) bool { return str(c["p"]) != key })
		case len(up) == 1 && up[0] == "channels":
			eachObj(s["patterns"], func(q obj) {
				if n, ok := q["notes"].(obj); ok {
					delete(n, key)
				}
			})
			dropAutos(s, "ch/"+key+"/")
		case len(up) == 1 && up[0] == "tracks":
			dropAutos(s, "tr/"+key+"/")
		case up[len(up)-1] == "fx":
			dropAutos(s, chainOf(up)+"/fx/"+key+"/")
		}
	case "ins":
		insert(s, o)
	case "mov":
		v, ok, set := find(s, up)
		if l := list(v); ok && keyed(up) && *o.After != key {
			if i := slices.IndexFunc(l, func(x any) bool { return idOf(x) == key }); i >= 0 {
				x := l[i]
				set(put(slices.Delete(slices.Clone(l), i, i+1), x, o.After))
			}
		}
	case "new", "trim":
		v, ok, _ := find(s, up)
		n, isObj := v.(obj)
		if !ok || !isObj || !isNotes(p) {
			return
		}
		l, there := n[key]
		if o.Op == "new" && !there && has(list(s["channels"]), key) {
			n[key] = []any{}
		}
		if o.Op == "trim" && there && len(list(l)) == 0 {
			delete(n, key)
		}
	}
}

func insert(s obj, o Step) {
	p := o.p
	if !keyed(p) {
		return
	}
	x := clone(o.Value).(obj)
	id := str(x["id"])
	pats, chans := list(s["patterns"]), list(s["channels"])
	if isNotes(p) {
		v, ok, _ := find(s, p[:3])
		n, isObj := v.(obj)
		if !ok || !isObj || !has(chans, p[3]) || has(list(n[p[3]]), id) {
			return
		}
		for c, l := range n {
			if has(list(l), id) {
				n[c] = keep(l, func(y obj) bool { return str(y["id"]) != id })
			}
		}
		n[p[3]] = put(list(n[p[3]]), x, o.After)
		return
	}
	if p[0] == "marks" && s["marks"] == nil {
		s["marks"] = []any{}
	}
	v, ok, set := find(s, p)
	if !ok || has(list(v), id) {
		return
	}
	switch {
	case len(p) == 1 && p[0] == "autos":
		if !steers(s, str(x["target"])) {
			return
		}
	case len(p) == 1 && p[0] == "patterns": // without the notes of channels deleted meanwhile
		if n, isObj := x["notes"].(obj); isObj {
			for c := range n {
				if !has(chans, c) {
					delete(n, c)
				}
			}
		}
	case len(p) == 1 && p[0] == "tracks": // a track that comes back: its clips may have moved on
		here := map[string]bool{}
		eachObj(s["tracks"], func(t obj) { eachObj(t["clips"], func(c obj) { here[str(c["id"])] = true }) })
		x["clips"] = keep(x["clips"], func(c obj) bool { return !here[str(c["id"])] && has(pats, str(c["p"])) })
	case len(p) == 3 && p[2] == "clips":
		if !has(pats, str(x["p"])) {
			return
		}
		keepClips(s, func(c obj) bool { return str(c["id"]) != id })
		v, _, set = find(s, p)
	}
	set(put(list(v), x, o.After))
	if len(p) == 3 && p[2] == "pts" {
		sortPoints(s, p)
	}
}

func clone(v any) any {
	switch x := v.(type) {
	case obj:
		o := make(obj, len(x))
		for k, y := range x {
			o[k] = clone(y)
		}
		return o
	case []any:
		l := make([]any, len(x))
		for i, y := range x {
			l[i] = clone(y)
		}
		return l
	}
	return v
}
