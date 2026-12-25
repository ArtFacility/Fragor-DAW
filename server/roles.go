package main

import (
	"errors"
	"slices"
	"strings"
)

// Who may do what in a session. web/src/may.ts asks the same questions before an edit, to say why not; this answer counts.

const (
	host     = "host"
	editor   = "editor"
	listener = "listener"
)

// May holds the switches for an editor.
type May struct {
	Notes       bool `json:"notes"`       // notes and patterns
	Arrange     bool `json:"arrange"`     // clips, sections, tracks, tempo, key
	Instruments bool `json:"instruments"` // channels and their sounds
	Mixer       bool `json:"mixer"`       // levels and effects
	Automation  bool `json:"automation"`
}

var (
	mayAll      = May{true, true, true, true, true}
	errListener = errors.New("listeners can't change the song")
	errHostOnly = errors.New("only the host may change that")
	errOwnPin   = errors.New("only your own pins")
)

func notAllowed(what string) error { return errors.New("the host has not allowed changes to " + what) }

// permit tells whether somebody may make this whole change. The song is as it was before it.
func permit(role, name string, m May, s obj, steps []Step) error {
	resized := map[string]bool{} // patterns whose length this change sets; their clips follow
	for _, o := range steps {
		if o.Op == "set" && len(o.p) == 3 && o.p[0] == "patterns" && o.p[2] == "len" {
			resized[o.p[1]] = true
		}
	}
	for _, o := range steps {
		if err := permitStep(role, name, m, s, o, resized); err != nil {
			return err
		}
	}
	return nil
}

func permitStep(role, name string, m May, s obj, o Step, resized map[string]bool) error {
	p := o.p
	if role == host {
		return nil
	}
	if p[0] == "marks" {
		by := ""
		if x, ok := o.Value.(obj); ok && o.Op == "ins" {
			by = str(x["by"])
		} else if v, ok, _ := find(s, p); ok && len(p) > 1 {
			by = str(v.(obj)["by"])
		} else if len(p) == 2 {
			return nil // gone already
		}
		if by != name {
			return errOwnPin
		}
		return nil
	}
	if role != editor {
		return errListener
	}
	last := p[len(p)-1]
	switch p[0] {
	case "name", "project":
		return errHostOnly
	case "patterns":
		if !m.Notes {
			return notAllowed("notes and patterns")
		}
	case "autos":
		if !m.Automation {
			return notAllowed("automation")
		}
	case "channels":
		level := len(p) == 3 && slices.Contains([]string{"vol", "pan", "mute", "solo"}, last)
		chain := len(p) > 2 && p[2] == "fx"
		if level && !m.Mixer || chain && !m.Mixer && !m.Instruments {
			return notAllowed("the mixer and effects")
		}
		if !level && !chain && !m.Instruments {
			return notAllowed("instruments")
		}
	case "sends", "master":
		if !m.Mixer {
			return notAllowed("the mixer and effects")
		}
	case "tracks":
		if len(p) > 2 && p[2] != "clips" && p[2] != "name" && p[2] != "color" {
			if !m.Mixer {
				return notAllowed("the mixer and effects")
			}
			return nil
		}
		if m.Arrange {
			return nil
		}
		if o.Op == "set" && len(p) == 5 && p[2] == "clips" && (last == "l" || last == "o") && m.Notes {
			if c, ok, _ := find(s, p[:4]); ok && resized[str(c.(obj)["p"])] {
				return nil
			}
		}
		return notAllowed("the arrangement")
	default: // tempo, swing, key, scale, sections, pads
		if !m.Arrange {
			return notAllowed("the arrangement")
		}
	}
	return nil
}

// sampleRefs gives the library sounds that a value from a step refers to.
func sampleRefs(steps []Step) []string {
	var out []string
	add := func(v any) {
		if id := str(v); id != "" {
			out = append(out, id)
		}
	}
	for _, o := range steps {
		x, isObj := o.Value.(obj)
		switch {
		case strings.HasSuffix(o.Path, "/inst/sample"):
			add(o.Value)
		case strings.HasSuffix(o.Path, "/inst") && isObj:
			add(x["sample"])
		case o.Path == "channels" && isObj:
			if i, ok := x["inst"].(obj); ok {
				add(i["sample"])
			}
		case o.p[0] == "pads":
			add(o.Value)
			for _, y := range list(o.Value) {
				add(y)
			}
		}
	}
	return out
}

// songRefs gives every library sound a song uses.
func songRefs(s obj) []string {
	var steps []Step
	eachObj(s["channels"], func(c obj) { steps = append(steps, Step{Path: "channels", p: []string{"channels"}, Value: c}) })
	return sampleRefs(append(steps, Step{Path: "pads", p: []string{"pads"}, Value: s["pads"]}))
}

// giveIDs gives notes and points their own ids where they have none, as withIds in engine/ops.ts does.
func giveIDs(s obj) {
	eachObj(s["patterns"], func(p obj) {
		seen := map[string]bool{}
		notes, _ := p["notes"].(obj)
		for _, l := range notes {
			eachObj(l, func(n obj) { own(n, seen) })
		}
	})
	eachObj(s["autos"], func(a obj) {
		seen := map[string]bool{}
		eachObj(a["pts"], func(p obj) { own(p, seen) })
	})
}

func own(o obj, seen map[string]bool) {
	id := str(o["id"])
	if id == "" || seen[id] {
		id = newID()[:10]
		o["id"] = id
	}
	seen[id] = true
}
