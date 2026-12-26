package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestNewer(t *testing.T) {
	for _, c := range []struct {
		mine, latest string
		want         bool
	}{
		{"v0.6.0", "v0.6.1", true}, {"v0.9.0", "v0.10.0", true}, {"v0.10.0", "v0.9.9", false}, {"v0.6.0", "v0.6.0", false}, {"0.6", "v0.6.1", true}, {"v1.0.0", "v0.99.0", false},
		{"v0.6.0-3-gabc123", "v0.7.0", false}, {"v0.6.0-dirty", "v0.7.0", false}, {"dev", "v9.0.0", false}, {"", "v9.0.0", false}, {"v0.6.0", "v0.7.0-rc1", false}, {"v0.6.0", "nonsense", false}, {"v0.6.0", "", false},
	} {
		if got := newer(c.mine, c.latest); got != c.want {
			t.Errorf("newer(%q, %q) = %v", c.mine, c.latest, got)
		}
	}
}

// pretend is a GitHub that answers what it is told, and counts the questions.
func pretend(t *testing.T, mine string, h http.HandlerFunc) (*Updates, *atomic.Int32, *http.ServeMux) {
	t.Helper()
	n := &atomic.Int32{}
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n.Add(1)
		if r.Header.Get("User-Agent") != "Fragor" || r.URL.RawQuery != "" || r.Header.Get("Cookie") != "" {
			t.Errorf("the question says too much: %v %v", r.URL, r.Header)
		}
		h(w, r)
	}))
	t.Cleanup(s.Close)
	u := newUpdates(openSettings(t.TempDir()))
	u.mine, u.from, u.client.Timeout = mine, s.URL, 300*time.Millisecond
	m := http.NewServeMux()
	u.routes(m)
	return u, n, m
}

func says(tag, rest string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, `{"tag_name":%q,"html_url":"https://evil.example/","body":"### New\n- <b>things</b>"%s}`, tag, rest)
	}
}

func call(m http.Handler, method, path, body string) (int, string) {
	w := httptest.NewRecorder()
	m.ServeHTTP(w, httptest.NewRequest(method, path, strings.NewReader(body)))
	return w.Code, w.Body.String()
}

func TestUpdates(t *testing.T) {
	ctx := context.Background()
	u, n, m := pretend(t, "v0.6.0", says("v0.7.0", ""))
	u.look(ctx)
	u.look(ctx)
	if _, b := call(m, "GET", "/api/update", ""); n.Load() != 1 || !strings.Contains(b, `"version":"v0.7.0"`) || !strings.Contains(b, `"skipped":false`) || strings.Contains(b, "evil") {
		t.Fatalf("asked %d times, said %s", n.Load(), b)
	}
	if again := (&Updates{s: openSettings(strings.TrimSuffix(u.s.file, "settings.json")), mine: "v0.6.0"}); again.shown()["release"] == nil {
		t.Error("it is forgotten when the app starts again")
	}
	if _, b := call(m, "PUT", "/api/update", `{"skip":"v0.7.0"}`); !strings.Contains(b, `"skipped":true`) {
		t.Errorf("not skipped: %s", b)
	}
	if c, _ := call(m, "PUT", "/api/update", `{"skip":"<script>"}`); c != 400 {
		t.Errorf("a strange version: %d", c)
	}
	_ = u.s.set(func(v *settingsV) { v.Looked -= 90000 }) // a day later there is another one
	u.tried = u.tried.Add(-25 * time.Hour)
	u.look(ctx)
	if n.Load() != 2 {
		t.Errorf("asked %d times after a day", n.Load())
	}
	if _, b := call(m, "PUT", "/api/update", `{"on":false}`); strings.Contains(b, "release") || !strings.Contains(b, `"on":false`) {
		t.Errorf("switched off, but it says %s", b)
	}
	_ = u.s.set(func(v *settingsV) { v.Looked = 0 })
	u.tried = time.Time{}
	u.look(ctx)
	if n.Load() != 2 {
		t.Error("it asks although it is switched off")
	}
	if _, b := call(m, "PUT", "/api/update", `{"on":true}`); n.Load() != 3 || !strings.Contains(b, "v0.7.0") {
		t.Errorf("switched on again: asked %d times, said %s", n.Load(), b)
	}
	opened := ""
	was := openPage
	openPage = func(to string) error { opened = to; return nil }
	defer func() { openPage = was }()
	if c, _ := call(m, "POST", "/api/open/release", ""); c != 200 || opened != sourceURL+"/releases/tag/v0.7.0" {
		t.Errorf("opened %q", opened)
	}
	if c, _ := call(m, "POST", "/api/open/anything", ""); c != 404 {
		t.Errorf("opened something else: %d", c)
	}
}

func TestNoUpdate(t *testing.T) {
	for name, c := range map[string]struct {
		mine string
		h    http.HandlerFunc
		asks int32
	}{
		"same":        {"v0.7.0", says("v0.7.0", ""), 1},
		"older":       {"v0.8.0", says("v0.7.0", ""), 1},
		"after a tag": {"v0.6.0-3-gabc", says("v0.7.0", ""), 0},
		"dev":         {"dev", says("v0.7.0", ""), 0},
		"draft":       {"v0.6.0", says("v0.7.0", `,"draft":true`), 1},
		"early":       {"v0.6.0", says("v0.7.0", `,"prerelease":true`), 1},
		"broken":      {"v0.6.0", func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte("<html>")) }, 1},
		"refused":     {"v0.6.0", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(403) }, 1},
		"slow":        {"v0.6.0", func(w http.ResponseWriter, r *http.Request) { time.Sleep(600 * time.Millisecond) }, 1},
	} {
		t.Run(name, func(t *testing.T) {
			u, n, m := pretend(t, c.mine, c.h)
			at := time.Now()
			u.look(context.Background())
			u.look(context.Background()) // an hour later: not again
			if _, b := call(m, "GET", "/api/update", ""); strings.Contains(b, "release") || n.Load() != c.asks {
				t.Errorf("asked %d times, said %s", n.Load(), b)
			}
			if time.Since(at) > 2*time.Second {
				t.Error("it waited too long")
			}
		})
	}
	u, _, m := pretend(t, "v0.6.0", says("v0.7.0", ""))
	u.from = "http://127.0.0.1:1/" // offline
	u.look(context.Background())
	if c, b := call(m, "GET", "/api/update", ""); c != 200 || strings.Contains(b, "release") {
		t.Errorf("offline: %d %s", c, b)
	}
}
