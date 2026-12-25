package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// appParty is a session in the app, whose doors can be opened.
func appParty(t *testing.T) *party {
	p := newParty(t, Options{Role: editor, May: mayAll, Copy: true})
	p.h = (&site{store: p.s, hub: p.hub, settings: openSettings(t.TempDir()), mode: "app"}).handler()
	return p
}

// throughApp is a guest whose page talks to their own Fragor, which finds the way with the invite.
func throughApp(t *testing.T, invite string) *guest {
	st, _ := openStore(t.TempDir())
	srv := httptest.NewServer((&site{store: st, hub: newHub(st), settings: openSettings(t.TempDir()), mode: "app"}).handler())
	t.Cleanup(srv.Close)
	return &guest{t: t, url: "ws" + strings.TrimPrefix(srv.URL, "http") + "/api/live/via?invite=" + url.QueryEscape(invite), last: map[string]json.RawMessage{}, files: map[uint32][]byte{}}
}

func (p *party) door(q msg, code int) Door {
	p.t.Helper()
	var r struct{ Door *Door }
	p.do("POST", "/api/live/"+p.id+"/door", mustString(q), code, &r)
	if r.Door == nil {
		return Door{}
	}
	return *r.Door
}

func (g *guest) sound(p *party) {
	g.t.Helper()
	id := ""
	for x := range p.hub.byKey(g.key).uses {
		id = x
	}
	g.say(msg{"get": msg{"r": 7, "item": id, "file": "a.wav"}})
	for k := ""; k != "file"; {
		if k = g.read(5 * time.Second); k == "" {
			g.t.Fatal("no file")
		}
	}
	if len(g.files[7]) != 160000 {
		g.t.Fatal(len(g.files[7]))
	}
}

func TestDirect(t *testing.T) {
	p := appParty(t)
	directHost = "127.0.0.1" // or Windows asks about its firewall
	defer func() { directHost = "" }()
	d := p.door(msg{"way": "direct", "port": 0, "address": "127.0.0.1"}, 200)
	if d.Way != "direct" || !d.Up {
		t.Fatal(d)
	}
	v, err := parseInvite(d.Invite, "")
	if err != nil || v.Addrs[0] != "127.0.0.1:8107" || v.Token != p.token {
		t.Fatal(v, err)
	}
	g := throughApp(t, d.Invite)
	if k := g.dial(msg{"token": p.token, "name": "Ben"}); k != "welcome" {
		t.Fatal(k)
	}
	g.do(`[["set","bpm",99]]`)
	p.host.until("do")
	if p.host.song["bpm"] != 99.0 {
		t.Fatal("the change did not arrive")
	}
	g.sound(p)

	// Somebody in between has another certificate, so the guest does not talk to them at all.
	var x directInvite
	b, _ := base64.RawURLEncoding.DecodeString(strings.TrimPrefix(d.Invite, directMark))
	_ = json.Unmarshal(b, &x)
	x.F[0] ^= 1
	if ws, err := (Invite{Addrs: x.A, Print: x.F, Token: x.T}).dial(bg); err == nil {
		ws.CloseNow()
		t.Fatal("a wrong certificate was accepted")
	} else if !errors.Is(err, errStranger) {
		t.Fatal(err)
	}
	// A wrong token.
	w := throughApp(t, d.Invite)
	if k := w.dial(msg{"token": "nope", "name": "Eve"}); k != "out" {
		t.Fatal(k)
	}
	// The end reaches the guest with its reason, and the port is free again.
	p.host.say(msg{"end": true})
	if e := g.until("end"); !strings.Contains(string(e), "ended the session") {
		t.Fatal(string(e))
	}
	time.Sleep(1300 * time.Millisecond)
	if _, err := v.dial(bg); err == nil {
		t.Fatal("the door is still open")
	}
}

func newTestRelay(t *testing.T, o relayOptions) (*relay, *httptest.Server) {
	r := newRelay(o)
	srv := httptest.NewServer(r.handler(""))
	t.Cleanup(srv.Close)
	return r, srv
}

func TestRelay(t *testing.T) {
	r, srv := newTestRelay(t, relayOptions{max: 2, perHost: 5, password: "sesame"})
	p := appParty(t)
	if e := p.door(msg{"way": "relay", "address": srv.URL, "password": "wrong"}, 400); e.Code != "" {
		t.Fatal(e)
	}
	d := p.door(msg{"way": "relay", "address": srv.URL, "password": "sesame"}, 200)
	if len(d.Code) != 9 || d.Invite != srv.URL+"/#join="+d.Code || !d.Up {
		t.Fatal(d)
	}
	p.door(msg{"way": "none"}, 200)
	if d = p.door(msg{"way": "relay", "address": srv.URL}, 200); !d.Up { // the password is kept from last time
		t.Fatal(d)
	}
	var about struct{ Settings map[string]any }
	if s := p.do("GET", "/api/about", "", 200, &about); about.Settings["relay"] != srv.URL || about.Settings["password"] != true || strings.Contains(s, "sesame") {
		t.Fatal(s)
	}
	// One guest with a browser on the relay's own page, one with their own Fragor and the code typed badly.
	page := &guest{t: t, url: "ws" + strings.TrimPrefix(srv.URL, "http") + "/api/live/ws?code=" + d.Code, last: map[string]json.RawMessage{}, files: map[uint32][]byte{}}
	if k := page.dial(msg{"token": strings.ReplaceAll(d.Code, "-", ""), "name": "Ben"}); k != "welcome" {
		t.Fatal(k, string(page.last["out"]))
	}
	host, _ := strings.CutPrefix(srv.URL, "http://")
	typed := strings.ToLower(strings.ReplaceAll(d.Code, "-", " ")) + "@" + host
	other := throughApp(t, typed)
	if k := other.dial(msg{"token": strings.ReplaceAll(d.Code, "-", ""), "name": "Cleo"}); k != "welcome" {
		t.Fatal(k, string(other.last["out"]))
	}
	page.do(`[["set","bpm",101]]`)
	other.until("do")
	p.host.until("do")
	if other.song["bpm"] != 101.0 || p.host.song["bpm"] != 101.0 {
		t.Fatal("the change did not arrive")
	}
	page.sound(p)
	if n := r.total.Load(); n < 160000 {
		t.Fatal(n)
	}
	// A wrong code.
	eve := &guest{t: t, url: "ws" + strings.TrimPrefix(srv.URL, "http") + "/api/live/ws?code=AAAA-AAAA", last: map[string]json.RawMessage{}, files: map[uint32][]byte{}}
	if k := eve.dial(msg{"token": "AAAAAAAA"}); k != "out" {
		t.Fatal(k)
	}
	// The host's line to the relay drops: the code stays, and people who are in stay in.
	r.mu.Lock()
	room := r.rooms[tidyCode(d.Code)]
	room.conn.CloseNow()
	r.mu.Unlock()
	for i := 0; ; i++ {
		time.Sleep(50 * time.Millisecond)
		p.do("GET", "/api/live", "", 200, nil)
		r.mu.Lock()
		back := room.conn != nil && len(r.rooms) == 1
		r.mu.Unlock()
		if back && i > 12 {
			break
		}
		if i > 200 {
			t.Fatal("the host did not come back to the relay")
		}
	}
	page.do(`[["set","bpm",102]]`)
	for other.song["bpm"] != 102.0 {
		other.until("do")
	}
	late := throughApp(t, d.Invite)
	if k := late.dial(msg{"token": strings.ReplaceAll(d.Code, "-", ""), "name": "Dan"}); k != "welcome" {
		t.Fatal(k)
	}
	// The end.
	p.host.say(msg{"end": true})
	other.until("end")
	for i := 0; ; i++ {
		r.mu.Lock()
		n := 0
		if x := r.rooms[tidyCode(d.Code)]; x != nil {
			n = x.guests
		}
		r.mu.Unlock()
		if n == 0 {
			break
		}
		if i > 100 {
			t.Fatal("guests are left on the relay")
		}
		time.Sleep(50 * time.Millisecond)
	}
}

func TestRelayGuessing(t *testing.T) {
	_, srv := newTestRelay(t, relayOptions{max: 2, perHost: 5})
	at := "ws" + strings.TrimPrefix(srv.URL, "http") + "/api/live/ws?code=" + newCode()
	refused := 0
	for range 40 {
		ws, resp, err := websocket.Dial(bg, at, nil)
		if err != nil {
			if resp != nil && resp.StatusCode == 429 {
				refused++
			}
			continue
		}
		ws.CloseNow()
	}
	if refused < 15 {
		t.Fatal("codes can be guessed at leisure: ", refused)
	}
}

func TestInvites(t *testing.T) {
	for _, c := range []struct{ in, relay, url, token string }{
		{"https://r.example.org/#join=K7QF-2MXP", "", "wss://r.example.org/api/live/ws?code=K7QF2MXP", "K7QF2MXP"},
		{"k7qf 2mxp@r.example.org", "", "wss://r.example.org/api/live/ws?code=K7QF2MXP", "K7QF2MXP"},
		{"K7QF2MXP", "https://r.example.org/fragor", "wss://r.example.org/fragor/api/live/ws?code=K7QF2MXP", "K7QF2MXP"},
		{"http://127.0.0.1:80/x/#join=0123abc", "", "ws://127.0.0.1:80/x/api/live/ws?code=0123abc", "0123abc"},
		{"K7QF2MXP", "", "", ""}, {"hello", "r", "", ""}, {"fragor1.zzz", "", "", ""}, {"file:///etc#join=a", "", "", ""},
	} {
		v, err := parseInvite(c.in, c.relay)
		if (err != nil) != (c.url == "") || v.URL != c.url || v.Token != c.token {
			t.Errorf("%q: %+v %v", c.in, v, err)
		}
	}
}
