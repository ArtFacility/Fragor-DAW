package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// guest is a person at the other end of a real WebSocket.
type guest struct {
	t     *testing.T
	url   string
	ws    *websocket.Conn
	key   string
	id    int
	song  obj
	seq   int
	n     int
	raw   map[string]json.RawMessage // the welcome
	last  map[string]json.RawMessage // the last message of each kind
	files map[uint32][]byte
}

var bg = context.Background()

func (g *guest) say(m any) {
	g.t.Helper()
	c, cancel := context.WithTimeout(bg, 5*time.Second)
	defer cancel()
	if err := g.ws.Write(c, websocket.MessageText, mustJSON(m)); err != nil {
		g.t.Log("write: ", err)
	}
}

// read takes in one message and tells its kind; "" when the connection is over.
func (g *guest) read(wait time.Duration) string {
	c, cancel := context.WithTimeout(bg, wait)
	defer cancel()
	t, b, err := g.ws.Read(c)
	if err != nil {
		return ""
	}
	if t == websocket.MessageBinary {
		r := binary.BigEndian.Uint32(b[1:])
		g.files[r] = append(g.files[r], b[6:]...)
		if b[5] == 1 {
			return "file"
		}
		return "part"
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(b, &m); err != nil {
		g.t.Fatal(err)
	}
	for k, v := range m {
		g.last[k] = v
		switch k {
		case "welcome":
			g.raw = map[string]json.RawMessage{}
			_ = json.Unmarshal(v, &g.raw)
			g.song = nil
			_ = json.Unmarshal(g.raw["song"], &g.song)
			_ = json.Unmarshal(g.raw["you"], &g.id)
			_ = json.Unmarshal(g.raw["key"], &g.key)
			_ = json.Unmarshal(g.raw["seq"], &g.seq)
		case "do":
			var d struct {
				S     int
				Steps []Step
			}
			if err := json.Unmarshal(v, &d); err != nil {
				g.t.Fatal(err)
			}
			if d.S != g.seq+1 {
				g.t.Errorf("change %d after %d", d.S, g.seq)
			}
			g.seq = d.S
			for _, o := range d.Steps {
				applyStep(g.song, o)
			}
		}
		return k
	}
	return "?"
}

// until reads on to a message of this kind.
func (g *guest) until(kind string) json.RawMessage {
	g.t.Helper()
	end := time.Now().Add(10 * time.Second)
	for time.Now().Before(end) {
		k := g.read(10 * time.Second)
		if k == kind {
			return g.last[kind]
		}
		if k == "" {
			g.t.Fatalf("the connection ended before %q (%s)", kind, g.last["out"])
		}
	}
	g.t.Fatalf("no %q", kind)
	return nil
}

func (g *guest) dial(hello msg) string {
	g.t.Helper()
	c, cancel := context.WithTimeout(bg, 5*time.Second)
	defer cancel()
	ws, _, err := websocket.Dial(c, g.url, nil)
	if err != nil {
		g.t.Fatal(err)
	}
	ws.SetReadLimit(64 << 20)
	g.ws = ws
	hello["v"] = protocol
	g.say(msg{"hello": hello})
	return g.read(5 * time.Second)
}

func (g *guest) do(raw string) {
	g.n++
	g.say(msg{"do": msg{"n": g.n, "steps": json.RawMessage(raw)}})
}

type party struct {
	*env
	hub   *Hub
	srv   *httptest.Server
	item  Item
	token string
	id    string
	host  *guest
}

const smallSong = `{"version":1,"name":"Marsh","project":"Night","bpm":120,"swing":0,"key":0,"scale":"minor","autos":[],"sections":[],"sends":[],"master":{"name":"Master","vol":0.8,"fx":[]},
"channels":[{"id":"c1","name":"Kick","color":"#D4A052","vol":0.8,"pan":0,"mute":false,"solo":false,"fx":[],"inst":{"type":"sample","p":{},"sample":"%s"}}],
"patterns":[{"id":"p1","name":"One","color":"#D4A052","len":16,"notes":{"c1":[{"t":0,"d":1,"k":60,"v":1}]}}],
"tracks":[{"id":"t1","name":"A","color":"#D4A052","vol":0.8,"pan":0,"mute":false,"solo":false,"fx":[],"sends":[0,0],"clips":[{"id":"k1","p":"p1","t":0,"l":16,"o":0}]}]}`

func newParty(t *testing.T, o Options) *party {
	t.Helper()
	st, err := openStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	h := newHub(st)
	p := &party{env: &env{t, st, handlerWith(st, h)}, hub: h}
	p.srv = httptest.NewServer(p.h)
	t.Cleanup(p.srv.Close)
	var snd Item
	p.do("POST", "/api/items", `{"kind":"sample","name":"Thud","data":{"root":60,"secret":"x"}}`, 201, &snd)
	p.put(snd.ID, "a.wav", strings.Repeat("abcdefgh", 20000), 0, 160000, 200)
	p.do("POST", "/api/items", mustString(msg{"kind": "song", "name": "Marsh", "project": "Night", "doc": json.RawMessage(fmt.Sprintf(smallSong, snd.ID))}), 201, &p.item)
	var r struct{ ID, Token, Key string }
	p.do("POST", "/api/live", mustString(msg{"item": p.item.ID, "name": "Host", "opts": o}), 201, &r)
	p.token, p.id = r.Token, r.ID
	t.Cleanup(func() { p.hub.closeAll("over") })
	p.host = p.guest()
	if k := p.host.dial(msg{"key": r.Key}); k != "welcome" {
		t.Fatal(k)
	}
	return p
}
func mustString(v any) string { return string(mustJSON(v)) }
func (p *party) guest() *guest {
	return &guest{t: p.t, url: "ws" + strings.TrimPrefix(p.srv.URL, "http") + "/api/live/ws", last: map[string]json.RawMessage{}, files: map[uint32][]byte{}}
}

// outsider comes in without access to the library, as over the internet.
func (p *party) outsider(name string) *guest {
	p.t.Helper()
	g := p.guest()
	srv := httptest.NewServer(outside(p.hub, nil))
	p.t.Cleanup(srv.Close)
	g.url = "ws" + strings.TrimPrefix(srv.URL, "http")
	if k := g.dial(msg{"token": p.token, "name": name}); k != "welcome" {
		p.t.Fatalf("%s: %s", k, g.last["out"])
	}
	return g
}

func TestLiveManyPeople(t *testing.T) {
	c := opsCases(t)[0]
	c.Then = slices.Repeat(c.Then, 5)
	st, _ := openStore(t.TempDir())
	hub := newHub(st)
	srv := httptest.NewServer(handlerWith(st, hub))
	defer srv.Close()
	name := "Many"
	it, err := st.create(Change{Kind: "song", Name: &name, Doc: mustJSON(c.Song)})
	if err != nil {
		t.Fatal(err)
	}
	s, key, err := hub.start(it.ID, "Host", "", (*User)(nil).sees, Options{Role: editor, May: mayAll})
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	folk := make([]*guest, 8)
	drops := 0
	var mu sync.Mutex
	total := 0
	for i := range folk {
		g := &guest{t: t, url: "ws" + strings.TrimPrefix(srv.URL, "http") + "/api/live/ws", last: map[string]json.RawMessage{}, files: map[uint32][]byte{}}
		folk[i] = g
		h := msg{"token": s.Token, "name": "Guest"}
		if i == 0 {
			h = msg{"key": key}
		}
		if k := g.dial(h); k != "welcome" {
			t.Fatal(k, string(g.last["out"]))
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			r := rand.New(rand.NewPCG(uint64(i), 5))
			waiting := map[int]string{} // sent, not confirmed
			seen := func() bool {
				switch g.read(8 * time.Second) {
				case "do":
					var d struct{ By, N int }
					_ = json.Unmarshal(g.last["do"], &d)
					if d.By == g.id {
						delete(waiting, d.N)
					}
				case "no":
					t.Errorf("refused: %s", g.last["no"])
					return false
				case "":
					t.Error("lost")
					return false
				}
				return true
			}
			for j, x := range c.Then {
				if j%8 != i || strings.Contains(string(x[0]), `"marks`) || strings.Contains(string(x[0]), `"pads`) { // pins of somebody else, sounds that are not there
					continue
				}
				g.n++
				waiting[g.n] = string(x[0])
				g.say(msg{"do": msg{"n": g.n, "steps": x[0]}})
				mu.Lock()
				total++
				mu.Unlock()
				if r.IntN(6) == 0 { // the line drops; some changes may have arrived, some not
					if r.IntN(2) == 0 {
						g.ws.CloseNow()
					} else {
						g.ws.Close(websocket.StatusGoingAway, "")
					}
					mu.Lock()
					drops++
					mu.Unlock()
					if k := g.dial(msg{"key": g.key}); k != "welcome" {
						t.Error("back: ", k, string(g.last["out"]))
						return
					}
					var n int
					_ = json.Unmarshal(g.raw["n"], &n)
					for k := 1; k <= g.n; k++ {
						if k <= n {
							delete(waiting, k)
						} else if w, ok := waiting[k]; ok {
							g.say(msg{"do": msg{"n": k, "steps": json.RawMessage(w)}})
						}
					}
				}
				for range r.IntN(4) {
					if len(waiting) > 0 && !seen() {
						return
					}
				}
			}
			for len(waiting) > 0 {
				if !seen() {
					return
				}
			}
		}()
	}
	wg.Wait()
	s.mu.Lock()
	want, seq := flatHash(t, s.song), s.seq
	s.mu.Unlock()
	if seq != total {
		t.Errorf("%d changes in line, %d were made", seq, total)
	}
	for i, g := range folk {
		for g.seq < seq && g.read(3*time.Second) != "" {
		}
		if got := flatHash(t, g.song); got != want {
			t.Errorf("person %d has another song", i)
		}
	}
	s.end("done")
	_, doc, err := st.get(it.ID)
	var saved obj
	if err != nil || json.Unmarshal(doc, &saved) != nil || flatHash(t, saved) != want {
		t.Error("the library has another song")
	}
	t.Logf("%d changes by 8 people, %d dropped connections", total, drops)
}

func TestLiveDoor(t *testing.T) {
	p := newParty(t, Options{May: mayAll})
	folk := []*guest{}
	for i := range 7 {
		folk = append(folk, p.outsider(fmt.Sprint("G", i)))
	}
	ninth := p.guest()
	if k := ninth.dial(msg{"token": p.token, "name": "Nine"}); k != "out" || !strings.Contains(string(ninth.last["out"]), "full") {
		t.Fatalf("%s %s", k, ninth.last["out"])
	}
	for _, h := range []msg{{"token": "wrong"}, {"token": ""}, {"key": "wrong"}, {"key": ""}, {}} {
		if g := p.guest(); g.dial(h) != "out" {
			t.Errorf("let in with %v", h)
		}
	}
	old := p.guest()
	c, cancel := context.WithTimeout(bg, 5*time.Second)
	defer cancel()
	old.ws, _, _ = websocket.Dial(c, old.url, nil)
	old.say(msg{"hello": msg{"v": 99, "token": p.token}})
	if old.read(5*time.Second) != "out" || !strings.Contains(string(old.last["out"]), "different versions") {
		t.Error("another version of Fragor")
	}
	// Taken out: the door closes, and the old key opens nothing.
	p.host.say(msg{"kick": folk[0].id})
	folk[0].until("out")
	p.host.until("opts")
	if g := p.guest(); g.dial(msg{"key": folk[0].key}) != "out" {
		t.Error("came back")
	}
	if g := p.guest(); g.dial(msg{"token": p.token, "name": "x"}) != "out" || !strings.Contains(string(g.last["out"]), "nobody else") {
		t.Error("the door is closed")
	}
	if folk[1].dial(msg{"key": folk[1].key}) != "welcome" {
		t.Error("those inside may come back")
	}
	// Names are told apart.
	p.host.say(msg{"opts": msg{"role": "listener", "may": mayAll}})
	p.host.until("opts")
	g := p.outsider("G1")
	var folkNow []Person
	_ = json.Unmarshal(g.raw["people"], &folkNow)
	if x := folkNow[len(folkNow)-1]; x.Name != "G1 2" || x.Role != listener {
		t.Errorf("%+v", x)
	}
	slots := map[int]bool{}
	for _, x := range folkNow {
		slots[x.Slot] = true
	}
	if len(slots) != 8 || slots[8] {
		t.Errorf("eight colours for eight people: %v", slots)
	}
}

func TestLiveSounds(t *testing.T) {
	p := newParty(t, Options{May: mayAll})
	var other, song2 Item
	p.do("POST", "/api/items", `{"kind":"sample","name":"Private"}`, 201, &other)
	p.put(other.ID, "a.wav", "secret", 0, 6, 200)
	p.do("POST", "/api/items", `{"kind":"song","name":"Private song","doc":{}}`, 201, &song2)
	g := p.outsider("Anna")
	var items []Item
	_ = json.Unmarshal(g.raw["items"], &items)
	if len(items) != 1 || items[0].Name != "Thud" || strings.Contains(string(items[0].Data), "secret") || !strings.Contains(string(items[0].Data), "root") {
		t.Fatalf("%+v %s", items, items[0].Data)
	}
	g.say(msg{"get": msg{"r": 7, "item": items[0].ID, "file": "a.wav"}})
	g.until("file")
	if len(g.files[7]) != 160000 {
		t.Fatal(len(g.files[7]))
	}
	for _, bad := range []msg{{"r": 1, "item": other.ID, "file": "a.wav"}, {"r": 1, "item": song2.ID, "file": "doc.json"}, {"r": 1, "item": items[0].ID, "file": "../doc.json"}, {"r": 1, "item": "../..", "file": "prefs.json"}} {
		g.say(msg{"get": bad})
		g.until("nofile")
	}
	g.do(`[["set","channels/c1/inst/sample","` + other.ID + `"]]`)
	if !strings.Contains(string(g.until("no")), "not in the session") {
		t.Error("a guest pointed at a private sound")
	}
	// The host may bring in a sound of their library; then everybody can fetch it.
	p.host.do(`[["set","channels/c1/inst/sample","` + other.ID + `"]]`)
	g.until("item")
	g.say(msg{"get": msg{"r": 8, "item": other.ID, "file": "a.wav"}})
	g.until("file")
	// A guest adds one of their own.
	data := bytes.Repeat([]byte("wave"), 40000)
	g.say(msg{"put": msg{"r": 9, "kind": "sample", "name": "Mine", "file": "s.wav", "size": len(data), "data": msg{"root": 48, "evil": 1}}})
	for i := 0; i < len(data); i += partSize {
		c, cancel := context.WithTimeout(bg, 5*time.Second)
		if err := g.ws.Write(c, websocket.MessageBinary, frame(2, 9, false, data[i:min(len(data), i+partSize)])); err != nil {
			t.Fatal(err)
		}
		cancel()
	}
	var got struct{ Item string }
	_ = json.Unmarshal(g.until("got"), &got)
	it, _, err := p.s.get(got.Item)
	if err != nil || it.Project != "Night" || it.Tags[0] != "from anna" || it.Files[0].Size != int64(len(data)) || strings.Contains(string(it.Data), "evil") {
		t.Fatalf("%v %+v %s", err, it, it.Data)
	}
	g.do(`[["set","channels/c1/inst/sample","` + got.Item + `"]]`)
	g.until("do")
	for _, m := range []msg{{"kind": "sample", "file": "s.exe", "size": 5}, {"kind": "song", "file": "s.wav", "size": 5}, {"kind": "sample", "file": "s.wav", "size": maxSound + 1}, {"kind": "inst", "file": "s.wav", "size": 5}, {"kind": "sample", "file": "../s.wav", "size": 5}} {
		m["r"], m["name"] = 1, "x"
		g.say(msg{"put": m})
		g.until("nofile")
	}
	// The library itself stays closed to outsiders.
	srv := httptest.NewServer(outside(p.hub, nil))
	defer srv.Close()
	for _, path := range []string{"/api/library", "/api/live", "/agent/list", "/api/items/" + other.ID} {
		if r, err := srv.Client().Get(srv.URL + path); err != nil || r.StatusCode < 400 {
			t.Errorf("%s: %v %v", path, r, err)
		}
	}
}

func TestLiveRoles(t *testing.T) {
	p := newParty(t, Options{May: May{Notes: true}})
	g := p.outsider("Anna")
	g.do(`[["set","bpm",90]]`)
	if !strings.Contains(string(g.until("no")), "arrangement") {
		t.Error(string(g.last["no"]))
	}
	g.do(`[["ins","patterns/p1/notes/c1",{"id":"x","t":4,"d":1,"k":60,"v":1}],["set","bpm",90]]`)
	g.until("no")
	g.do(`[["ins","patterns/p1/notes/c1",{"id":"x","t":4,"d":1,"k":60,"v":1}]]`)
	g.until("do")
	if num(g.song["bpm"]) != 120 || len(list(g.song["patterns"].([]any)[0].(obj)["notes"].(obj)["c1"])) != 2 {
		t.Error("a change counts whole or not at all")
	}
	p.host.say(msg{"who": msg{"id": g.id, "role": "listener"}})
	for !strings.Contains(string(g.until("people")), `"role":"listener"`) {
	}
	g.do(`[["del","patterns/p1/notes/c1/x"]]`)
	if !strings.Contains(string(g.until("no")), "listeners") {
		t.Error(string(g.last["no"]))
	}
	g.do(`[["ins","marks",{"id":"m1","t":4,"e":"🔥","by":"Anna","text":"nice"}]]`)
	g.until("do")
	g.do(`[["ins","marks",{"id":"m2","t":4,"e":"🔥","by":"Host"}]]`)
	g.until("no")
	// What only the host may do has no effect from others.
	for _, m := range []msg{{"end": true}, {"kick": 1}, {"opts": msg{"copy": true}}, {"who": msg{"id": g.id, "role": "editor", "may": mayAll}}, {"song": p.item.ID}} {
		g.say(m)
	}
	g.say(msg{"say": "  hello\u0007 "})
	if s := string(g.until("say")); !strings.Contains(s, `"text":"hello"`) || !strings.Contains(s, `"name":"Anna"`) {
		t.Error(s)
	}
	g.say(msg{"react": msg{"e": "<b>", "at": 1}})
	g.say(msg{"react": msg{"e": "🔥", "at": msg{"x": 1}}})
	g.until("react")
	s := p.hub.byToken(p.token)
	s.mu.Lock()
	if s.ended || s.opts.Copy || s.folk[1].Role != listener || num(s.song["bpm"]) != 120 {
		t.Error("a listener changed the session")
	}
	s.mu.Unlock()
	// Nonsense ends the connection of whoever sends it, and nothing else.
	for _, raw := range []string{`{"do":5}`, `not json`, `[]`} {
		x := p.guest()
		if x.dial(msg{"key": g.key}) != "welcome" {
			t.Fatal("back in")
		}
		_ = x.ws.Write(bg, websocket.MessageText, []byte(raw))
		for x.read(5*time.Second) != "" {
		}
	}
	x := p.guest()
	x.dial(msg{"key": g.key})
	for range 1000 {
		if x.ws.Write(bg, websocket.MessageText, []byte(`{"at":{}}`)) != nil {
			break
		}
	}
	for x.read(5*time.Second) != "" {
	}
	p.host.do(`[["set","bpm",100]]`)
	p.host.until("do")
}

func TestLiveSavingAndEnd(t *testing.T) {
	defer func(a, b time.Duration) { graceLost, graceClosed = a, b }(graceLost, graceClosed)
	graceLost, graceClosed = 600*time.Millisecond, 200*time.Millisecond
	p := newParty(t, Options{May: mayAll})
	g := p.outsider("Anna")
	p.do("POST", "/api/live", mustString(msg{"item": p.item.ID, "name": "Twice"}), 400, nil)
	p.do("DELETE", "/api/items/"+p.item.ID, "", 400, nil)
	p.do("PUT", "/api/items/"+p.item.ID, `{"rev":1,"doc":{}}`, 409, nil) // another window with the song open
	var v []int64
	if p.do("GET", "/api/items/"+p.item.ID+"/versions", "", 200, &v); len(v) != 1 {
		t.Error("the song from before the session is kept")
	}
	g.do(`[["set","bpm",90]]`)
	g.until("saved")
	it, doc, _ := p.s.get(p.item.ID)
	if it.Rev != 2 || !strings.Contains(string(doc), `"bpm":90`) || !strings.Contains(string(it.Data), `"seconds":2.66`) {
		t.Errorf("%d %s %.80s", it.Rev, it.Data, doc)
	}
	// The host drops out and comes back in time.
	key := p.host.key
	p.host.ws.CloseNow()
	g.until("hostaway")
	g.do(`[["set","bpm",91]]`)
	g.until("do")
	if p.host.dial(msg{"key": key}) != "welcome" || num(p.host.song["bpm"]) != 91 {
		t.Fatal("the host comes back to the song as it is")
	}
	time.Sleep(graceLost + 200*time.Millisecond)
	g.do(`[["set","bpm",92]]`)
	g.until("do")
	// The host opens another song, and everybody comes along.
	var two Item
	p.do("POST", "/api/items", mustString(msg{"kind": "song", "name": "Two", "doc": json.RawMessage(fmt.Sprintf(smallSong, ""))}), 201, &two)
	p.host.say(msg{"song": two.ID})
	var sw struct{ Song obj }
	if _ = json.Unmarshal(g.until("song"), &sw); str(sw.Song["name"]) != "Two" {
		t.Error("the next song")
	}
	if _, doc, _ = p.s.get(p.item.ID); !strings.Contains(string(doc), `"bpm":92`) {
		t.Error("the song before it is saved")
	}
	p.do("PUT", "/api/items/"+p.item.ID, `{"rev":999}`, 409, nil)
	g.seq++
	g.do(`[["set","bpm",70]]`)
	g.until("do")
	// The host closes the page: over soon, and saved.
	p.host.ws.Close(websocket.StatusGoingAway, "")
	g.until("end")
	if g.read(5*time.Second) != "" {
		t.Error("the connection closes")
	}
	if _, doc, _ = p.s.get(two.ID); !strings.Contains(string(doc), `"bpm":70`) {
		t.Error("saved at the end")
	}
	if len(p.hub.sessions()) != 0 || p.s.live[two.ID] {
		t.Error("nothing is left of the session")
	}
	if x := p.guest(); x.dial(msg{"key": g.key}) != "out" {
		t.Error("it is over")
	}
}

func TestLiveListenTogether(t *testing.T) {
	p := newParty(t, Options{May: mayAll})
	g := p.outsider("Anna")
	g.say(msg{"play": msg{"playing": true, "pos": 8}}) // not in the group: nobody hears it
	g.say(msg{"listen": true})
	var tr transport
	if _ = json.Unmarshal(g.until("play"), &tr); tr.Playing {
		t.Error("nothing plays yet")
	}
	g.say(msg{"play": msg{"playing": true, "pos": 8, "mode": msg{"kind": "range", "from": 0, "to": 64}}})
	_ = json.Unmarshal(p.host.until("play"), &tr)
	if !tr.Playing || tr.Pos != 8 || tr.By != g.id || tr.At < now() || tr.At > now()+listenAhead {
		t.Errorf("%+v", tr)
	}
	g.say(msg{"time": 5})
	var c []float64
	if _ = json.Unmarshal(g.until("clock"), &c); c[0] != 5 || int64(c[1])-now() > 50 {
		t.Error(c)
	}
	g.say(msg{"listen": false})
	g.until("people")
	if x := p.outsider("Ben"); !strings.Contains(string(x.raw["play"]), `"playing":false`) {
		t.Error("the last one out stops it")
	}
}
