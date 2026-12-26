package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Only the app looks for updates: it asks GitHub for the latest release, at most once a day, and says so in the page.
// It downloads nothing. The request says nothing but that somebody uses Fragor.
const (
	latestURL = "https://api.github.com/repos/ArtFacility/Fragor-DAW/releases/latest"
	sourceURL = "https://github.com/ArtFacility/Fragor-DAW"
	lookEvery = 24 * time.Hour
)

type release struct {
	Version string `json:"version"`
	Notes   string `json:"notes"`
}

type Updates struct {
	mu     sync.Mutex // one question at a time
	s      *Settings
	mine   string // the version that runs
	from   string
	client http.Client
	tried  time.Time // also without an answer, so that a GitHub that refuses is left alone for a day
}

func newUpdates(s *Settings) *Updates {
	from := latestURL
	if x := os.Getenv("FRAGOR_RELEASES"); x != "" { // a pretend GitHub, for the tests
		from = x
	}
	return &Updates{s: s, mine: version, from: from, client: http.Client{Timeout: 8 * time.Second}}
}

var plainVersion = regexp.MustCompile(`^v?(\d{1,6})\.(\d{1,6})(?:\.(\d{1,6}))?$`)

// numbers reads v1.2 or 1.2.3. Anything after that, as in v0.6.0-3-gabc, is not a release.
func numbers(v string) (n [3]int, ok bool) {
	m := plainVersion.FindStringSubmatch(v)
	if m == nil {
		return n, false
	}
	for i := range n {
		n[i], _ = strconv.Atoi(m[i+1])
	}
	return n, true
}

// newer says whether there is something to update to. A build that is not a release itself never asks for one.
func newer(mine, latest string) bool {
	a, ok := numbers(mine)
	b, ok2 := numbers(latest)
	if !ok || !ok2 {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return b[i] > a[i]
		}
	}
	return false
}

func (u *Updates) ask(ctx context.Context) (*release, error) {
	q, err := http.NewRequestWithContext(ctx, "GET", u.from, nil)
	if err != nil {
		return nil, err
	}
	q.Header.Set("Accept", "application/vnd.github+json")
	q.Header.Set("User-Agent", "Fragor")
	r, err := u.client.Do(q)
	if err != nil {
		return nil, err
	}
	defer r.Body.Close()
	if r.StatusCode != 200 {
		return nil, errors.New("answered " + r.Status)
	}
	var a struct {
		Tag               string `json:"tag_name"`
		Body              string
		Draft, Prerelease bool
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&a); err != nil {
		return nil, err
	}
	if _, ok := numbers(a.Tag); !ok || a.Draft || a.Prerelease {
		return nil, errors.New("no release that counts")
	}
	if len(a.Body) > 20000 {
		a.Body = strings.ToValidUTF8(a.Body[:20000], "") + "…"
	}
	return &release{Version: a.Tag, Notes: a.Body}, nil
}

// look asks if it is time to. Without an answer nothing changes, and nobody is told: it is tried again later.
func (u *Updates) look(ctx context.Context) {
	u.mu.Lock()
	defer u.mu.Unlock()
	v := u.s.get()
	since := time.Since(time.Unix(v.Looked, 0))
	if _, ok := numbers(u.mine); !ok || v.NoUpdates || (since >= 0 && since < lookEvery) || (!u.tried.IsZero() && time.Since(u.tried) < lookEvery) {
		return
	}
	u.tried = time.Now()
	r, err := u.ask(ctx)
	if err != nil {
		log.Printf("no news about updates: %v", err)
		return
	}
	if u.s.get().NoUpdates { // switched off meanwhile
		return
	}
	_ = u.s.set(func(v *settingsV) { v.Looked, v.Latest = time.Now().Unix(), r })
}

func (u *Updates) run(ctx context.Context) {
	for {
		u.look(ctx)
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Hour):
		}
	}
}

func (u *Updates) shown() msg {
	v := u.s.get()
	a := msg{"on": !v.NoUpdates}
	if !v.NoUpdates && v.Latest != nil && newer(u.mine, v.Latest.Version) {
		a["release"], a["skipped"] = v.Latest, v.Skipped == v.Latest.Version
	}
	return a
}

func (u *Updates) routes(m *http.ServeMux) {
	m.HandleFunc("GET /api/update", func(w http.ResponseWriter, r *http.Request) { reply(w, 200, u.shown()) })
	m.HandleFunc("PUT /api/update", func(w http.ResponseWriter, r *http.Request) {
		var q struct {
			On   *bool
			Skip *string
		}
		if !body(w, r, 1<<12, &q) {
			return
		}
		if q.Skip != nil {
			if _, ok := numbers(*q.Skip); !ok && *q.Skip != "" {
				reply(w, 400, msg{"error": "no such version"})
				return
			}
		}
		if err := u.s.set(func(v *settingsV) {
			if q.On != nil {
				v.NoUpdates = !*q.On
			}
			if q.Skip != nil {
				v.Skipped = *q.Skip
			}
		}); err != nil {
			reply(w, 500, msg{"error": err.Error()})
			return
		}
		if q.On != nil && *q.On {
			u.mu.Lock()
			u.tried = time.Time{}
			u.mu.Unlock()
			u.look(r.Context())
		}
		reply(w, 200, u.shown())
	})
	// The page can't choose an address: only these three open in the usual browser.
	m.HandleFunc("POST /api/open/{what}", func(w http.ResponseWriter, r *http.Request) {
		to := map[string]string{"source": sourceURL, "bugs": sourceURL + "/issues"}[r.PathValue("what")]
		if v := u.s.get().Latest; r.PathValue("what") == "release" && v != nil {
			to = sourceURL + "/releases/tag/" + url.PathEscape(v.Version)
		}
		if to == "" {
			http.NotFound(w, r)
			return
		}
		if err := openPage(to); err != nil {
			reply(w, 500, msg{"error": "No browser opened. The address is " + to})
			return
		}
		reply(w, 200, msg{"url": to})
	})
}

// openPage shows an address in the browser this computer usually uses.
var openPage = func(to string) error {
	if f := os.Getenv("FRAGOR_OPENED"); f != "" { // the tests read it from a file
		return os.WriteFile(f, []byte(to), 0o600)
	}
	c := exec.Command("xdg-open", to)
	if runtime.GOOS == "windows" {
		c = exec.Command("rundll32", "url.dll,FileProtocolHandler", to)
	}
	return c.Run()
}
