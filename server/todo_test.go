package main

import (
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type todoList struct{ Requests []Request }

func (m *member) todo() string {
	m.t.Helper()
	var l todoList
	m.do("GET", "/api/library", nil, 200, &l)
	out := []string{}
	for _, r := range l.Requests {
		out = append(out, r.Name)
	}
	return strings.Join(out, ",")
}

// A file of Fragor 0.5 loads, and everything a person can do with an entry.
func TestTodo(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "requests.json"), []byte(`[{"id":"0123456789abcdef","project":"Night","kind":"sound","name":"Old one","note":"from 0.5","max":2,"variations":3,"from":"game","status":"open","created":"2026-10-01T10:00:00Z","updated":"2026-10-01T10:00:00Z"}]`), 0o600)
	st, err := openStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(handler(st))
	defer srv.Close()
	m := &member{t, srv.URL, &http.Client{}}
	if m.todo() != "Old one" {
		t.Fatal(m.todo())
	}
	var r Request
	m.do("POST", "/api/requests", msg{"name": " Boss theme ", "kind": "music", "priority": 1, "status": "done", "item": "x", "from": "somebody"}, 201, &r)
	if r.Name != "Boss theme" || r.Kind != "music" || r.Prio != 1 || r.Status != "open" || r.Item != "" || r.From != "" || r.Project != "" {
		t.Fatalf("%+v", r)
	}
	at := "/api/requests/" + r.ID
	m.do("POST", "/api/requests", msg{"name": "  "}, 400, nil)
	m.do("PUT", at, msg{"project": "Night", "note": "slow", "kind": "nonsense", "priority": -9, "max": 9999, "variations": 99}, 200, &r)
	if r.Project != "Night" || r.Note != "slow" || r.Kind != "sound" || r.Prio != -1 || r.Max != 600 || r.Count != 10 || r.Name != "Boss theme" {
		t.Fatalf("%+v", r)
	}
	var song Item
	m.do("POST", "/api/items", msg{"kind": "song", "name": "Boss", "doc": msg{}}, 201, &song)
	m.do("PUT", at, msg{"status": "done", "item": "nothing"}, 400, nil)
	m.do("PUT", at, msg{"status": "gone"}, 400, nil)
	m.do("PUT", at, msg{"status": "done", "item": song.ID}, 200, &r)
	// Agents are told that the song that answers them has no file yet.
	var l []struct{ ID, Status, Song string }
	if m.do("GET", "/agent/requests?project=night", nil, 200, &l); len(l) != 2 || l[0].Song != "Boss" || l[0].Status != "done" || l[1].Song != "" {
		t.Fatalf("%+v", l)
	}
	r = Request{}
	m.do("PUT", at, msg{"status": "open"}, 200, &r)
	if r.Status != "open" || r.Item != "" {
		t.Fatalf("%+v", r)
	}
	// Agents add; changing and deleting is for people.
	m.do("POST", "/agent/request", msg{"project": "Night", "name": "Wind", "kind": "ambience", "priority": 1}, 201, &r)
	if r.Kind != "ambience" || r.Prio != 1 {
		t.Fatalf("%+v", r)
	}
	m.do("DELETE", "/agent/requests", nil, 405, nil)
	m.do("DELETE", at, nil, 200, nil)
	m.do("DELETE", at, nil, 404, nil)
	again, err := openStore(dir)
	if err != nil || len(again.asked("")) != 2 {
		t.Fatal(err, again.asked(""))
	}
}

func TestTodoWithAccounts(t *testing.T) {
	st, _ := openStore(t.TempDir())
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
	ida.do("POST", "/api/setup", msg{"code": acc.setup, "name": "Ida", "password": "long enough"}, 201, nil)
	ids := map[string]string{}
	for n, m := range map[string]*member{"Ben": ben, "Cleo": cleo} {
		var p personOut
		ida.do("POST", "/api/people", msg{"name": n, "password": "long enough"}, 201, &p)
		m.do("POST", "/api/login", msg{"name": n, "password": "long enough"}, 200, nil)
		ids[n] = p.ID
	}
	var r, own Request
	ben.do("POST", "/api/requests", msg{"project": "Marsh", "name": "Frogs"}, 201, &r)
	ben.do("POST", "/api/requests", msg{"name": "For me"}, 201, &own)
	if r.From != "Ben" || ben.todo() != "For me,Frogs" {
		t.Fatal(r, ben.todo())
	}
	at := "/api/requests/" + r.ID
	// Whoever has no part in the project doesn't know it, and a stranger gets nothing at all.
	if cleo.todo() != "" {
		t.Fatal(cleo.todo())
	}
	for _, x := range []struct {
		m    *member
		code int
	}{{cleo, 404}, {eve, 401}} {
		x.m.do("PUT", at, msg{"status": "done"}, x.code, nil)
		x.m.do("DELETE", at, nil, x.code, nil)
		x.m.do("PUT", "/api/requests/"+own.ID, msg{"note": "x"}, x.code, nil)
	}
	eve.do("POST", "/api/requests", msg{"name": "x"}, 401, nil)
	cleo.do("POST", "/api/requests", msg{"project": "Marsh", "name": "x"}, 400, nil)
	// Shared to look at: seen, not changed. Shared to edit: changed.
	share := func(right string) {
		ben.do("PUT", "/api/projects/people", msg{"project": "Marsh", "person": ids["Cleo"], "right": right}, 200, nil)
	}
	share("view")
	if cleo.todo() != "Frogs" {
		t.Fatal(cleo.todo())
	}
	cleo.do("PUT", at, msg{"status": "done"}, 403, nil)
	cleo.do("DELETE", at, nil, 403, nil)
	cleo.do("POST", "/api/requests", msg{"project": "Marsh", "name": "x"}, 400, nil)
	share("edit")
	var hers, hidden Item
	cleo.do("POST", "/api/items", msg{"kind": "sound", "name": "Croak", "project": "Marsh"}, 201, &hers)
	ben.do("POST", "/api/items", msg{"kind": "sound", "name": "Private"}, 201, &hidden)
	cleo.do("PUT", at, msg{"status": "done", "item": hidden.ID}, 400, nil)
	cleo.do("PUT", at, msg{"status": "done", "item": hers.ID}, 200, &r)
	if r.Status != "done" || r.Item != hers.ID {
		t.Fatalf("%+v", r)
	}
	// Moving an entry into a project of somebody else is adding to it.
	ida.do("POST", "/api/requests", msg{"project": "Secret", "name": "Plot"}, 201, nil)
	cleo.do("PUT", at, msg{"project": "Secret"}, 400, nil)
	cleo.do("DELETE", at, nil, 200, nil)
	if ben.todo() != "For me" {
		t.Fatal(ben.todo())
	}
}

// A saved pattern is seen like a song, with the sounds it plays, and never by agents.
func TestSavedPatterns(t *testing.T) {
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
	ida, ben := person(), person()
	var p personOut
	ida.do("POST", "/api/setup", msg{"code": acc.setup, "name": "Ida", "password": "long enough"}, 201, nil)
	ida.do("POST", "/api/people", msg{"name": "Ben", "password": "long enough"}, 201, &p)
	ben.do("POST", "/api/login", msg{"name": "Ben", "password": "long enough"}, 200, nil)
	var snd, pat Item
	ida.do("POST", "/api/items", msg{"kind": "sample", "name": "Thud"}, 201, &snd)
	ida.do("POST", "/api/items", msg{"kind": "pattern", "name": "Riff", "project": "Marsh", "doc": msg{"channels": []msg{{"id": "a", "inst": msg{"type": "sample", "sample": snd.ID}}}}}, 201, &pat)
	if ben.names() != "" {
		t.Fatal(ben.names())
	}
	ida.do("PUT", "/api/projects/people", msg{"project": "Marsh", "person": p.ID, "right": "view"}, 200, nil)
	if n := ben.names(); !strings.Contains(n, "Riff") || !strings.Contains(n, "Thud") {
		t.Fatal(n)
	}
	ben.do("PUT", "/api/items/"+pat.ID, msg{"rev": pat.Rev, "name": "Mine"}, 403, nil)

	plain := httptest.NewServer(handler(st))
	defer plain.Close()
	m := &member{t, plain.URL, &http.Client{}}
	var l []Item
	if m.do("GET", "/agent/list", nil, 200, &l); len(l) != 0 {
		t.Fatal(l)
	}
	m.do("GET", "/agent/file/"+pat.ID+"/x.wav", nil, 404, nil)
}
