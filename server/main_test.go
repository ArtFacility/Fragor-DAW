package main

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type env struct {
	t *testing.T
	s *Store
	h http.Handler
}

func setup(t *testing.T) *env {
	s, err := openStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return &env{t, s, handler(s)}
}
func (e *env) do(method, path, body string, want int, out any) string {
	e.t.Helper()
	w := httptest.NewRecorder()
	e.h.ServeHTTP(w, httptest.NewRequest(method, path, strings.NewReader(body)))
	if w.Code != want {
		e.t.Fatalf("%s %s: got %d, want %d: %s", method, path, w.Code, want, w.Body)
	}
	if out != nil {
		if err := json.Unmarshal(w.Body.Bytes(), out); err != nil {
			e.t.Fatal(err)
		}
	}
	return w.Body.String()
}
func (e *env) put(id, name, data string, off, total, want int) {
	e.t.Helper()
	e.do("PUT", fmt.Sprintf("/api/items/%s/files/%s?offset=%d&total=%d&key=00000000000000aa", id, name, off, total), data, want, nil)
}

func TestSaveConflictAndReload(t *testing.T) {
	e := setup(t)
	var a, b Item
	e.do("POST", "/api/items", `{"kind":"song","name":" Marsh ","tags":["Dark","dark",""],"doc":{"n":1}}`, 201, &a)
	if a.Name != "Marsh" || len(a.Tags) != 1 || a.Rev != 1 {
		t.Fatalf("%+v", a)
	}
	e.do("PUT", "/api/items/"+a.ID, `{"rev":1,"doc":{"n":2}}`, 200, &b)
	e.do("PUT", "/api/items/"+a.ID, `{"rev":1,"doc":{"n":3}}`, 409, nil)
	e.do("PUT", "/api/items/"+a.ID, `{"rev":2,"name":"  "}`, 400, nil)
	s2, err := openStore(e.s.dir)
	if err != nil {
		t.Fatal(err)
	}
	it, doc, err := s2.get(a.ID)
	if err != nil || it.Rev != 2 || string(doc) != `{"n":2}` {
		t.Fatalf("%v %+v %s", err, it, doc)
	}
	e.do("POST", "/api/items", `{"kind":"virus","name":"x"}`, 400, nil)
	e.do("GET", "/api/items/ffffffffffffffff", "", 404, nil)
}

func TestUploadInParts(t *testing.T) {
	e := setup(t)
	var a Item
	e.do("POST", "/api/items", `{"kind":"sound","name":"Splat","project":"Menaces","tags":["wet"]}`, 201, &a)
	e.put(a.ID, "splat_1.ogg", "hello ", 0, 11, 200)
	e.do("GET", "/api/items/"+a.ID+"/files/splat_1.ogg", "", 404, nil)
	e.put(a.ID, "splat_1.ogg", "world", 8, 11, 400)
	e.put(a.ID, "splat_1.ogg", "hello ", 0, 11, 200) // a repeated part
	e.put(a.ID, "splat_1.ogg", "world", 6, 11, 200)
	if got := e.do("GET", "/api/items/"+a.ID+"/files/splat_1.ogg", "", 200, nil); got != "hello world" {
		t.Fatal(got)
	}
	e.put(a.ID, "splat_2.ogg", "x", 0, 1, 200)
	e.do("PUT", "/api/items/"+a.ID, `{"rev":1,"files":["splat_2.ogg"]}`, 200, &a)
	if len(a.Files) != 1 {
		t.Fatal(a.Files)
	}
	for _, n := range []string{"..%2F..%2Fx.ogg", "x.html", "..ogg", "a%5Cb.ogg", "item.json"} {
		e.put(a.ID, n, "x", 0, 1, 400)
		e.do("GET", "/api/items/"+a.ID+"/files/"+n, "", 404, nil)
	}
	e.do("PUT", "/api/items/"+a.ID+"/files/a.ogg?offset=0&total=1&key=../../x", "x", 400, nil)
}

func TestBin(t *testing.T) {
	e := setup(t)
	var a Item
	e.do("POST", "/api/items", `{"kind":"song","name":"Old"}`, 201, &a)
	e.do("DELETE", "/api/items/"+a.ID, "", 200, nil)
	e.do("PUT", "/api/items/"+a.ID, `{"rev":1}`, 404, nil)
	e.do("POST", "/api/items/"+a.ID+"/restore", "", 200, nil)
	e.do("DELETE", "/api/items/"+a.ID, "", 200, nil)
	e.s.sweep()
	e.do("GET", "/api/items/"+a.ID, "", 200, nil)
	e.s.now = func() time.Time { return time.Now().Add(31 * 24 * time.Hour) }
	e.s.sweep()
	e.do("GET", "/api/items/"+a.ID, "", 404, nil)
}

func TestAgents(t *testing.T) {
	e := setup(t)
	var snd, song Item
	e.do("POST", "/api/items", `{"kind":"sound","name":"Splat","project":"Menaces","tags":["wet"]}`, 201, &snd)
	e.do("POST", "/api/items", `{"kind":"song","name":"Secret","project":"Menaces"}`, 201, &song)
	var l []Item
	if e.do("GET", "/agent/list", "", 200, &l); len(l) != 0 {
		t.Fatal("a sound without files is not finished")
	}
	e.put(snd.ID, "splat.ogg", "x", 0, 1, 200)
	for q, n := range map[string]int{"": 1, "?project=menaces": 1, "?project=other": 0, "?tag=wet": 1, "?tag=dry": 0, "?q=spl": 1, "?kind=music": 0} {
		if e.do("GET", "/agent/list"+q, "", 200, &l); len(l) != n {
			t.Fatalf("%s: %d", q, len(l))
		}
	}
	e.do("GET", "/agent/file/"+snd.ID+"/splat.ogg", "", 200, nil)
	e.do("DELETE", "/api/items/"+snd.ID, "", 200, nil)
	e.do("GET", "/agent/file/"+snd.ID+"/splat.ogg", "", 404, nil)
	var r, r2 Request
	e.do("POST", "/agent/request", `{"project":"Menaces","name":"Wet step","note":"short","status":"done"}`, 201, &r)
	e.do("POST", "/agent/request", `{"project":"Menaces","name":"wet step"}`, 201, &r2)
	if r.Status != "open" || r.ID != r2.ID {
		t.Fatalf("%+v %+v", r, r2)
	}
	e.do("POST", "/agent/request", `{"name":"x"}`, 400, nil)
	e.do("PUT", "/api/requests/"+r.ID, `{"status":"done","item":"`+snd.ID+`"}`, 200, &r)
	var rs []Request
	if e.do("GET", "/agent/requests?project=menaces", "", 200, &rs); len(rs) != 1 || rs[0].Status != "done" {
		t.Fatal(rs)
	}
	e.do("DELETE", "/agent/list", "", 405, nil)
}

func TestOtherSitesCannotWrite(t *testing.T) {
	e := setup(t)
	r := httptest.NewRequest("POST", "/api/items", strings.NewReader(`{"kind":"song","name":"x"}`))
	r.Header.Set("Sec-Fetch-Site", "cross-site")
	w := httptest.NewRecorder()
	if e.h.ServeHTTP(w, r); w.Code != 403 {
		t.Fatal(w.Code)
	}
}

func TestBackup(t *testing.T) {
	e := setup(t)
	var a Item
	e.do("POST", "/api/items", `{"kind":"song","name":"x","doc":{}}`, 201, &a)
	r, n := tar.NewReader(bytes.NewReader([]byte(e.do("GET", "/agent/backup", "", 200, nil)))), 0
	for {
		_, err := r.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		n++
	}
	if n != 2 {
		t.Fatal(n)
	}
}

func TestPrefsAndPresets(t *testing.T) {
	e := setup(t)
	e.do("PUT", "/api/prefs/fav", `["p:Kick"]`, 200, nil)
	e.do("PUT", "/api/prefs/recent", `[]`, 200, nil)
	e.do("PUT", "/api/prefs/..%2Fx", `[]`, 400, nil)
	e.do("PUT", "/api/prefs/fav", `["`, 400, nil)
	e.do("PUT", "/api/prefs/fav", `"`+strings.Repeat("x", 70<<10)+`"`, 400, nil)
	e.do("POST", "/api/items", `{"kind":"preset","name":"Mine","data":{"inst":{"type":"chip"}}}`, 201, nil)
	s2, err := openStore(e.s.dir)
	if err != nil {
		t.Fatal(err)
	}
	var l struct {
		Items []Item
		Prefs map[string][]string
	}
	(&env{t, s2, handler(s2)}).do("GET", "/api/library", "", 200, &l)
	if len(l.Items) != 1 || len(l.Prefs) != 2 || len(l.Prefs["fav"]) != 1 {
		t.Fatalf("%+v", l)
	}
	if got := e.do("GET", "/agent/list", "", 200, nil); strings.TrimSpace(got) != "[]" { // not for agents
		t.Fatal(got)
	}
}

func wavOf(samples, rate int) string {
	b := make([]byte, 44+samples*2)
	copy(b, "RIFF\x00\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00")
	for i, v := range []uint32{uint32(rate), uint32(rate * 2)} {
		b[24+i*4], b[25+i*4], b[26+i*4] = byte(v), byte(v>>8), byte(v>>16)
	}
	b[32], b[34] = 2, 16
	copy(b[36:], "data")
	b[40], b[41], b[42] = byte(samples*2), byte(samples*2>>8), byte(samples*2>>16)
	return string(b)
}

func TestPack(t *testing.T) {
	e := setup(t)
	add := func(body string, files ...string) Item {
		var it Item
		e.do("POST", "/api/items", body, 201, &it)
		for _, f := range files {
			d := wavOf(22050, 44100)
			e.put(it.ID, f, d, 0, len(d), 200)
		}
		return it
	}
	add(`{"kind":"music","name":"Night","project":"Menace","data":{"bpm":96,"takes":[{"file":"night_calm_loop","section":"Calm","loop":true,"lufs":-16}]}}`, "night_calm_loop.wav", "night_calm_loop.ogg")
	add(`{"kind":"sound","name":"Splat","project":"menace"}`, "splat.wav")
	add(`{"kind":"sound","name":"Splat two","project":"Menace"}`, "splat.wav")
	add(`{"kind":"sound","name":"Other","project":"Elsewhere"}`, "other.wav")
	gone := add(`{"kind":"sound","name":"Gone","project":"Menace"}`, "gone.wav")
	e.do("DELETE", "/api/items/"+gone.ID, "", 200, nil)
	body := e.do("GET", "/agent/pack?project=Menace&wav=1", "", 200, nil)
	z, err := zip.NewReader(strings.NewReader(body), int64(len(body)))
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	var p Pack
	for _, f := range z.File {
		seen[f.Name] = true
		if f.Name == "pack.json" {
			r, _ := f.Open()
			if err := json.NewDecoder(r).Decode(&p); err != nil {
				t.Fatal(err)
			}
		}
	}
	if len(z.File) != 5 || !seen["README.txt"] || !seen["music/night_calm_loop.wav"] || !seen["sounds/splat.wav"] {
		t.Fatalf("the pack holds %v", seen)
	}
	for _, it := range p.Items {
		for _, f := range it.Files {
			if !seen[f.Path] {
				t.Errorf("%s is listed but not there", f.Path)
			}
			if f.Seconds != 0.5 || f.Rate != 44100 || f.Channels != 1 {
				t.Errorf("%s measured wrong: %+v", f.Path, f)
			}
		}
	}
	m := p.Items[0]
	if m.Kind != "music" || m.BPM != 96 || !m.Files[0].Loop || m.Files[0].LoopEnd != 22050 || m.Files[0].Section != "Calm" || m.Files[0].LUFS != -16 {
		t.Errorf("music listed wrong: %+v", m)
	}
	e.do("GET", "/api/pack?project=Nothing", "", 404, nil)
}

func TestTheManifestNamesThePort(t *testing.T) {
	f := filepath.Join(t.TempDir(), "experiment.yaml")
	if a := manifestAddr(f); a != "127.0.0.1:8105" {
		t.Fatalf("without a manifest: %s", a)
	}
	for text, want := range map[string]string{
		"title: Fragor\nbackend: 127.0.0.1:8106\nbackend_paths: [/api/]\n": "127.0.0.1:8106",
		"title: Fragor\r\nbackend: 127.0.0.1:8107\r\n":                     "127.0.0.1:8107",
		"backend: 0.0.0.0:8106\n":                                          "127.0.0.1:8105", // never open to the network
	} {
		if err := os.WriteFile(f, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
		if a := manifestAddr(f); a != want {
			t.Errorf("%q: %s", text, a)
		}
	}
}
