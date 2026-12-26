package main

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func steps(t *testing.T, raw string) []Step {
	t.Helper()
	var l []Step
	if err := json.Unmarshal([]byte(raw), &l); err != nil {
		t.Fatal(raw, err)
	}
	return l
}

// What people really do is allowed: random edits, the finished examples and all ready-made sounds.
func TestSchemaAllowsRealWork(t *testing.T) {
	n := 0
	try := func(s obj, l []Step) {
		t.Helper()
		if err := checkRoom(s, l); err != nil {
			t.Fatal(err)
		}
		for _, o := range l {
			if err := checkStep(o); err != nil {
				b, _ := json.Marshal(o)
				t.Fatalf("%v\n%.400s", err, b)
			}
			applyStep(s, o)
			n++
		}
		if err := songNode.check(any(clone(s)), "song"); err != nil && !strings.Contains(err.Error(), "/p: ") { // a knob turned while somebody swapped the sound stays behind, unused
			t.Fatal("afterwards: ", err)
		}
	}
	for _, c := range opsCases(t) {
		for _, x := range c.Then {
			delete(c.Song, "version")
			try(c.Song, steps(t, string(x[0])))
		}
	}
	raw, err := os.ReadFile("../engine/fixtures/real.json")
	if err != nil {
		t.Fatal(err)
	}
	var real []struct {
		Song  obj
		Steps []Step
	}
	if err := json.Unmarshal(raw, &real); err != nil {
		t.Fatal(err)
	}
	for _, r := range real {
		delete(r.Song, "version")
		try(r.Song, r.Steps)
	}
	t.Logf("%d steps are fine", n)
}

func TestNonsenseIsRefused(t *testing.T) {
	note := `{"id":"n","t":0,"d":1,"k":60,"v":1}`
	for _, raw := range []string{
		`["set","bpm",1e9]`, `["set","bpm","120"]`, `["set","bpm",null]`, `["set","version",2]`, `["set","channels",[]]`, `["set","channels/a",{}]`, `["set","channels/a/id","b"]`,
		`["set","channels/a/color","red;}"]`, `["set","channels/a/color","url(http://x)"]`, `["set","channels/a/inst/p/cut",-5]`, `["set","channels/a/inst/p/__proto__",1]`, `["set","channels/a/evil",1]`,
		`["set","channels/a/inst/soft",{"cut":-5}]`, `["set","channels/a/inst/soft/cut",1e9]`, `["set","channels/a/inst/soft",{"bogus":1}]`, `["set","channels/a/inst",{"type":"sub","p":{},"soft":{"cut":1}}]`, `["set","channels/a/inst/soft",5]`,
		`["set","channels/a/inst",{"type":"virus","p":{}}]`, `["set","channels/a/inst",{"type":"chip","p":{"bogus":300}}]`, `["set","channels/a/name","` + strings.Repeat("x", 200) + `"]`,
		`["ins","patterns/p/notes/__proto__",` + note + `]`, `["ins","patterns/p/notes/constructor",` + note + `]`, `["ins","patterns/p/notes/c",{"id":"n","t":0,"d":1,"k":60}]`,
		`["ins","patterns/p/notes/c",{"id":"<img src=x>","t":0,"d":1,"k":60,"v":1}]`, `["ins","patterns/p/notes/c",{"id":"n","t":0,"d":1,"k":600,"v":1}]`, `["ins","patterns/p/notes/c",{"id":"n","t":0,"d":1,"k":60,"v":1,"x":{}}]`,
		`["ins","tracks/t/clips",{"id":"c","p":"p","t":1e12,"l":1,"o":0}]`, `["ins","bpm",{"id":"x"}]`, `["ins","tracks",{"id":"t"}]`, `["del","bpm"]`, `["del","channels/a/inst"]`, `["del","channels/a/inst/type"]`, `["del","version"]`,
		`["mov","bpm",""]`, `["new","tracks/t/clips"]`, `["set","autos/a/target","javascript:x"]`, `["set","",1]`, `["set","channels//vol",1]`, `["set","pads",["a","b","c","d","e","f","g","h","i","j","k"]]`,
	} {
		if err := checkStep(steps(t, "["+raw+"]")[0]); err == nil {
			t.Errorf("allowed: %.120s", raw)
		}
	}
	for _, raw := range []string{`[]`, `["set"]`, `["set","bpm"]`, `["set",1,2]`, `["ins","tracks",5]`, `["ins","tracks",{}]`, `["mov","tracks/a"]`, `["del","a","b"]`, `["boom","a"]`, `{}`, `"set"`, `["set","` + strings.Repeat("a/", 300) + `",1]`} {
		var o Step
		if json.Unmarshal([]byte(raw), &o) == nil {
			t.Errorf("read: %.80s", raw)
		}
	}
	s := obj{"sections": []any{}}
	var l []Step
	for range 501 {
		l = append(l, steps(t, `[["ins","sections",{"id":"a","name":"x","t":0,"l":1}]]`)...)
	}
	if checkRoom(s, l) == nil {
		t.Error("lists can grow for ever")
	}
}

func TestSoftEnd(t *testing.T) {
	for _, raw := range []string{
		`["set","channels/a/inst/soft",{"cut":300,"env":1}]`, `["set","channels/a/inst/soft/cut",300]`, `["del","channels/a/inst/soft"]`, `["set","channels/a/inst/soft",{}]`,
		`["set","channels/a/inst",{"type":"sub","p":{"cut":3000},"soft":{"cut":300},"more":[{"inst":{"type":"fm","p":{"index":3},"soft":{"index":1}},"vol":1,"pan":0,"tune":0}]}]`,
	} {
		if err := checkStep(steps(t, "["+raw+"]")[0]); err != nil {
			t.Errorf("%s: %v", raw, err)
		}
	}
}

func TestRoles(t *testing.T) {
	raw, err := os.ReadFile("../engine/fixtures/roles.json") // the browser is tested with it too
	if err != nil {
		t.Fatal(err)
	}
	var fix struct {
		Song   obj
		Groups map[string][]json.RawMessage
		Pins   [][2]json.RawMessage
	}
	if err := json.Unmarshal(raw, &fix); err != nil {
		t.Fatal(err)
	}
	s := fix.Song
	one := map[string]May{"notes": {Notes: true}, "arrange": {Arrange: true}, "instruments": {Instruments: true}, "mixer": {Mixer: true}, "automation": {Automation: true}}
	for g, l := range fix.Groups {
		for _, raw := range l {
			o := steps(t, "["+string(raw)+"]")
			for sw, m := range one {
				if err := permit(editor, "Anna", m, s, o); (err == nil) != (sw == g) {
					t.Errorf("%s with only %s: %v", raw, sw, err)
				}
			}
			if permit(listener, "Anna", mayAll, s, o) == nil || permit(host, "Anna", May{}, s, o) != nil {
				t.Errorf("listener or host: %s", raw)
			}
		}
	}
	for _, x := range fix.Pins {
		if err := permit(listener, "Anna", May{}, s, steps(t, "["+string(x[0])+"]")); (err == nil) != (string(x[1]) == "true") {
			t.Errorf("%s: %v", x[0], err)
		}
	}
	if permit(editor, "Anna", mayAll, s, steps(t, `[["set","name","x"]]`)) == nil {
		t.Error("only the host renames")
	}
	if permit(editor, "Anna", May{Notes: true}, s, steps(t, `[["set","patterns/p/len",32],["set","tracks/t/clips/c/l",32]]`)) != nil {
		t.Error("clips follow the length of their pattern")
	}
	if permit(editor, "Anna", May{Instruments: true}, s, steps(t, `[["set","channels/c/fx/f/on",true]]`)) != nil {
		t.Error("the effects of a channel are part of its sound")
	}
	if got := sampleRefs(steps(t, `[["set","channels/c/inst",{"type":"sample","sample":"s1"}],["set","channels/c/inst/sample","s2"],["set","pads",["s3"]],["ins","channels",{"id":"q","inst":{"sample":"s4"}}]]`)); strings.Join(got, " ") != "s1 s2 s3 s4" {
		t.Errorf("sounds a change uses: %v", got)
	}
}

// An instrument may bring up to three more synths along, and no samples among them.
func TestLayers(t *testing.T) {
	synth := `"type":"sub","p":{}`
	layer := func(inst, rest string) string {
		return `{"inst":{` + inst + `},"vol":0.5,"pan":0,"tune":12` + rest + `}`
	}
	fine := layer(synth, "")
	for l, good := range map[string]bool{
		fine: true, fine + "," + fine + "," + fine: true, layer(synth, `,"off":true`): true,
		fine + "," + fine + "," + fine + "," + fine: false, layer(synth+`,"sample":"abcdefgh"`, ""): false, layer(synth+`,"more":[]`, ""): false, layer(synth, `,"evil":1`): false,
		`{"inst":{` + synth + `},"vol":50,"pan":0,"tune":0}`: false, `{"vol":1,"pan":0,"tune":0}`: false,
	} {
		if err := checkStep(steps(t, `[["set","channels/a/inst",{`+synth+`,"more":[`+l+`]}]]`)[0]); (err == nil) != good {
			t.Errorf("%.120s: %v", l, err)
		}
	}
}
