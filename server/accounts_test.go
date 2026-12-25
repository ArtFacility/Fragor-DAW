package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/coder/websocket"
)

type member struct {
	t   *testing.T
	url string
	c   *http.Client
}

func (m *member) do(method, path string, in any, code int, out any) {
	m.t.Helper()
	q, _ := http.NewRequest(method, m.url+path, strings.NewReader(mustString(in)))
	r, err := m.c.Do(q)
	if err != nil {
		m.t.Fatal(err)
	}
	defer r.Body.Close()
	b, _ := io.ReadAll(r.Body)
	if r.StatusCode != code {
		m.t.Fatalf("%s %s: %d %s", method, path, r.StatusCode, b)
	}
	if out != nil {
		if err := json.Unmarshal(b, out); err != nil {
			m.t.Fatal(err, string(b))
		}
	}
}

func (m *member) names() string {
	m.t.Helper()
	var l struct{ Items []Item }
	m.do("GET", "/api/library", nil, 200, &l)
	out := []string{}
	for _, it := range l.Items {
		out = append(out, it.Name)
	}
	return strings.Join(out, ",")
}

func TestAccounts(t *testing.T) {
	dir := t.TempDir()
	st, _ := openStore(dir)
	acc, err := openAccounts(st)
	if err != nil {
		t.Fatal(err)
	}
	hub := newHub(st)
	acc.onOff = hub.drop
	defer hub.closeAll("over")
	srv := httptest.NewServer((&site{store: st, hub: hub, acc: acc, mode: "server"}).handler())
	defer srv.Close()
	person := func() *member {
		j, _ := cookiejar.New(nil)
		return &member{t, srv.URL, &http.Client{Jar: j}}
	}
	ida, ben, cleo, eve := person(), person(), person(), person()

	// Nothing works without signing in, and the first account needs the code from the log.
	for _, x := range [][2]string{{"GET", "/api/library"}, {"POST", "/api/items"}, {"GET", "/api/items/0123456789abcdef"}, {"GET", "/api/pack?project=x"}, {"GET", "/api/live"}, {"POST", "/api/live"}, {"GET", "/api/people"}, {"PUT", "/api/prefs/fav"}, {"POST", "/api/projects/rename"}, {"GET", "/api/live/ws"}} {
		eve.do(x[0], x[1], msg{}, 401, nil)
	}
	eve.do("GET", "/agent/list", nil, 404, nil)
	eve.do("GET", "/agent/backup", nil, 404, nil)
	eve.do("POST", "/api/setup", msg{"code": "AAAA-AAAA", "name": "Eve", "password": "long enough"}, 400, nil)
	ida.do("POST", "/api/setup", msg{"code": acc.setup, "name": "Ida", "password": "short"}, 400, nil)
	ida.do("POST", "/api/setup", msg{"code": strings.ToLower(acc.setup), "name": "Ida", "password": "long enough"}, 201, nil)
	eve.do("POST", "/api/setup", msg{"code": "AAAA-AAAA", "name": "Eve", "password": "long enough"}, 400, nil)
	var b, c personOut
	ida.do("POST", "/api/people", msg{"name": "Ben", "password": "ben's password"}, 201, &b)
	ida.do("POST", "/api/people", msg{"name": "Cleo", "password": "cleo's password"}, 201, &c)
	ida.do("POST", "/api/people", msg{"name": "ben", "password": "another one"}, 400, nil)
	ben.do("POST", "/api/login", msg{"name": "Ben", "password": "wrong"}, 403, nil)
	ben.do("POST", "/api/login", msg{"name": "ben", "password": "ben's password"}, 200, nil)
	cleo.do("POST", "/api/login", msg{"name": "Cleo", "password": "cleo's password"}, 200, nil)
	ben.do("POST", "/api/people", msg{"name": "Dan", "password": "dan's password"}, 403, nil)
	raw, _ := os.ReadFile(acc.file)
	if strings.Contains(string(raw), "password") || strings.Contains(string(raw), "long enough") {
		t.Fatal("a password is in the file")
	}

	// Projects are private until they are shared.
	var snd, song Item
	ben.do("POST", "/api/items", msg{"kind": "sample", "name": "Thud"}, 201, &snd) // in no project: Ben's own
	doc := json.RawMessage(fmt.Sprintf(smallSong, snd.ID))
	ben.do("POST", "/api/items", msg{"kind": "song", "name": "Marsh", "project": "Night", "doc": doc}, 201, &song)
	at := "/api/items/" + song.ID
	if n := cleo.names(); n != "" {
		t.Fatal(n)
	}
	if n := ida.names(); n != "" { // administrators look after accounts, not into projects
		t.Fatal(n)
	}
	cleo.do("GET", at, nil, 404, nil)
	cleo.do("PUT", at, msg{"rev": 1, "name": "Mine"}, 404, nil)
	cleo.do("DELETE", at, nil, 404, nil)
	cleo.do("GET", at+"/versions", nil, 404, nil)
	cleo.do("POST", "/api/items", msg{"kind": "song", "name": "x", "project": "night", "doc": doc}, 400, nil)
	cleo.do("POST", "/api/projects/rename", msg{"from": "Night", "to": "Day"}, 403, nil)
	cleo.do("PUT", "/api/projects/people", msg{"project": "Night", "person": c.ID, "right": "edit"}, 403, nil)
	cleo.do("POST", "/api/live", msg{"item": song.ID}, 403, nil)

	ben.do("PUT", "/api/projects/people", msg{"project": "Night", "person": c.ID, "right": "view"}, 200, nil)
	if n := cleo.names(); !strings.Contains(n, "Marsh") || !strings.Contains(n, "Thud") { // the song's sounds come with it
		t.Fatal(n)
	}
	cleo.do("GET", at, nil, 200, nil)
	cleo.do("GET", "/api/items/"+snd.ID, nil, 200, nil)
	cleo.do("PUT", at, msg{"rev": 1, "name": "Mine"}, 403, nil)
	cleo.do("DELETE", "/api/items/"+snd.ID, nil, 403, nil)
	cleo.do("POST", "/api/items", msg{"kind": "song", "name": "x", "project": "Night", "doc": doc}, 400, nil)
	ben.do("PUT", "/api/projects/people", msg{"project": "Night", "person": c.ID, "right": "edit"}, 200, nil)
	cleo.do("PUT", at, msg{"rev": 1, "name": "Marsh 2"}, 200, nil)
	cleo.do("POST", "/api/projects/rename", msg{"from": "Night", "to": "Day"}, 403, nil)
	ben.do("POST", "/api/projects/rename", msg{"from": "Night", "to": "Day"}, 200, nil)
	cleo.do("GET", at, nil, 200, nil) // the rights moved along
	var about struct{ Projects map[string]string }
	cleo.do("GET", "/api/about", nil, 200, &about)
	if about.Projects["Day"] != "edit" || len(about.Projects) != 1 {
		t.Fatal(about)
	}

	// Favourites are everybody's own.
	ben.do("PUT", "/api/prefs/fav", []string{"p:kick"}, 200, nil)
	var l struct{ Prefs map[string]json.RawMessage }
	cleo.do("GET", "/api/library", nil, 200, &l)
	if len(l.Prefs) != 0 {
		t.Fatal(l.Prefs)
	}

	// Sessions: names come from the account, strangers need an account unless guests are allowed.
	var r struct{ ID, Token, Key string }
	ben.do("POST", "/api/live", msg{"item": song.ID, "name": "The Boss", "opts": Options{Role: editor, May: mayAll}}, 201, &r)
	ws := "ws" + strings.TrimPrefix(srv.URL, "http") + "/api/live/ws"
	join := func(m *member, hello msg) *guest {
		g := &guest{t: t, url: ws, last: map[string]json.RawMessage{}, files: map[uint32][]byte{}}
		s, resp, err := websocket.Dial(bg, ws, &websocket.DialOptions{HTTPClient: m.c})
		if err != nil {
			if resp == nil || resp.StatusCode != 401 {
				t.Fatal(err)
			}
			return nil
		}
		g.ws = s
		hello["v"] = protocol
		g.say(msg{"hello": hello})
		if k := g.read(5e9); k != "welcome" {
			t.Fatal(k, string(g.last["out"]))
		}
		return g
	}
	if join(eve, msg{"token": r.Token}) != nil {
		t.Fatal("a stranger is in")
	}
	host := join(ben, msg{"key": r.Key})
	second := join(cleo, msg{"token": r.Token, "name": "Ben"})
	var folk []Person
	_ = json.Unmarshal(second.raw["people"], &folk)
	if folk[0].Name != "Ben" || folk[1].Name != "Cleo" {
		t.Fatal(folk)
	}
	host.do(`[["set","project","Else"]]`)
	if why := string(host.until("no")); !strings.Contains(why, "another project") {
		t.Fatal(why)
	}
	ben.do("PUT", "/api/guests", msg{"on": true}, 403, nil)
	ida.do("PUT", "/api/guests", msg{"on": true}, 200, nil)
	third := join(eve, msg{"token": r.Token, "name": "Eve"})
	if string(third.raw["member"]) != "false" || string(second.raw["member"]) != "true" {
		t.Fatal(string(third.raw["member"]))
	}
	// An account that is closed is out at once.
	ida.do("PUT", "/api/people/"+c.ID, msg{"off": true}, 200, nil)
	if k := string(second.until("out")); !strings.Contains(k, "closed") {
		t.Fatal(k)
	}
	cleo.do("GET", "/api/library", nil, 401, nil)
	cleo.do("POST", "/api/login", msg{"name": "Cleo", "password": "cleo's password"}, 403, nil)
	ida.do("PUT", "/api/people/"+b.ID, msg{"password": "a new password"}, 200, nil) // signs Ben out everywhere
	third.until("end")
	ben.do("GET", "/api/library", nil, 401, nil)

	// What `fragor password` does while the server runs.
	pass, err := resetPassword(dir, "Cleo")
	if err != nil {
		t.Fatal(err)
	}
	cleo.do("POST", "/api/login", msg{"name": "Cleo", "password": pass}, 200, nil)
	cleo.do("PUT", "/api/me/password", msg{"old": "nope", "new": "another password"}, 403, nil)
	cleo.do("PUT", "/api/me/password", msg{"old": pass, "new": "another password"}, 200, nil)
	cleo.do("GET", "/api/library", nil, 200, nil)
	cleo.do("POST", "/api/logout", nil, 200, nil)
	cleo.do("GET", "/api/library", nil, 401, nil)

	// Everything is still there after a restart.
	again, err := openAccounts(st)
	if err != nil || len(again.People) != 3 || again.project("day") == nil || again.setup != "" {
		t.Fatal(err, len(again.People))
	}
	// Guessing passwords gets slow.
	last := 0
	for range 14 {
		q, _ := http.NewRequest("POST", srv.URL+"/api/login", strings.NewReader(`{"name":"Ida","password":"guess"}`))
		r, err := eve.c.Do(q)
		if err != nil {
			t.Fatal(err)
		}
		r.Body.Close()
		last = r.StatusCode
	}
	if last != 429 {
		t.Fatal(last)
	}
}
