// The Fragor server: the library of songs, sounds and instruments behind the browser app, and the read-only
// routes that agents on the same machine use. What it listens on, and who may use it, is in run.go.
package main

import (
	"archive/tar"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

func reply(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, err error) {
	code, msg := http.StatusInternalServerError, "the server could not save or read this"
	switch {
	case errors.Is(err, errNotFound):
		code, msg = 404, "not found"
	case errors.Is(err, errBad):
		code, msg = 400, strings.TrimPrefix(err.Error(), "bad request: ")
	default:
		log.Print(err)
	}
	reply(w, code, map[string]string{"error": msg})
}

func body(w http.ResponseWriter, r *http.Request, max int64, v any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, max)).Decode(v); err != nil {
		reply(w, 400, map[string]string{"error": "unreadable request: " + err.Error()})
		return false
	}
	return true
}

func serve(w http.ResponseWriter, r *http.Request, s *Store) {
	p, err := s.file(r.PathValue("id"), r.PathValue("name"))
	if err != nil {
		fail(w, err)
		return
	}
	types := map[string]string{".wav": "audio/wav", ".ogg": "audio/ogg", ".mp3": "audio/mpeg"}
	t := types[filepath.Ext(p)]
	if t == "" {
		t = "application/octet-stream"
	}
	w.Header().Set("Content-Type", t)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if r.URL.Query().Has("sum") { // the address names the exact contents
		w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "no-cache")
	}
	http.ServeFile(w, r, p)
}

// site is one running Fragor. Accounts are set on a dedicated server only, settings in the app only.
type site struct {
	store    *Store
	hub      *Hub
	acc      *Accounts
	settings *Settings
	mode     string // plain, app, server
}

func handler(s *Store) http.Handler { return handlerWith(s, newHub(s)) }

func handlerWith(s *Store, hub *Hub) http.Handler {
	return (&site{store: s, hub: hub, mode: "plain"}).handler()
}

func (x *site) handler() http.Handler {
	s, hub := x.store, x.hub
	m := http.NewServeMux()
	// in passes who asks: nil where there are no accounts, and otherwise only people who signed in.
	in := func(f func(http.ResponseWriter, *http.Request, *User)) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			var u *User
			if x.acc != nil {
				if u = x.acc.user(r); u == nil {
					reply(w, 401, msg{"error": "sign in first"})
					return
				}
			}
			f(w, r, u)
		}
	}
	// see and change look an item up first. What somebody may not see does not exist for them.
	see := func(f func(http.ResponseWriter, *http.Request, *User, Item)) http.HandlerFunc {
		return in(func(w http.ResponseWriter, r *http.Request, u *User) {
			it, _, err := s.get(r.PathValue("id"))
			if err != nil || !u.sees(it) {
				fail(w, errNotFound)
				return
			}
			f(w, r, u, it)
		})
	}
	change := func(f func(http.ResponseWriter, *http.Request, *User, Item)) http.HandlerFunc {
		return see(func(w http.ResponseWriter, r *http.Request, u *User, it Item) {
			if !u.edits(it) {
				reply(w, 403, msg{"error": "you may look at this, not change it"})
				return
			}
			f(w, r, u, it)
		})
	}
	m.HandleFunc("GET /api/about", func(w http.ResponseWriter, r *http.Request) {
		a := msg{"mode": x.mode, "version": version}
		if x.settings != nil {
			a["settings"] = x.settings.shown()
		}
		if x.acc != nil {
			x.acc.mu.Lock()
			a["setup"], a["guests"] = len(x.acc.People) == 0, x.acc.Guests
			x.acc.mu.Unlock()
			if u := x.acc.user(r); u != nil {
				a["user"], a["projects"] = personOut{ID: u.ID, Name: u.Name, Admin: u.Admin}, u.rights()
			}
		}
		reply(w, 200, a)
	})
	m.HandleFunc("GET /api/library", in(func(w http.ResponseWriter, r *http.Request, u *User) {
		s.sweep()
		if u == nil {
			p, _ := s.pref("", "", nil)
			reply(w, 200, map[string]any{"items": s.list(func(*Item) bool { return true }), "requests": s.asked(""), "prefs": p})
			return
		}
		p, err := s.pref(u.ID, "", nil)
		if err != nil {
			fail(w, err)
			return
		}
		used, items := x.acc.used(u), []Item{}
		for _, it := range s.list(func(*Item) bool { return true }) {
			x.acc.mu.Lock()
			ok := u.right(it.Project, it.Owner) != ""
			x.acc.mu.Unlock()
			if ok || used[it.ID] && it.Kind != "song" && it.Deleted == nil {
				items = append(items, it)
			}
		}
		todo := slices.DeleteFunc(s.asked(""), func(r Request) bool { return !u.seesRequest(r) })
		reply(w, 200, map[string]any{"items": items, "requests": todo, "prefs": p})
	}))
	x.todoRoutes(m, in)
	m.HandleFunc("POST /api/items", in(func(w http.ResponseWriter, r *http.Request, u *User) {
		var c Change
		if !body(w, r, 40<<20, &c) {
			return
		}
		if u != nil {
			c.owner = u.ID
			if c.Project != nil {
				if err := u.into(clean(*c.Project, 80)); err != nil {
					fail(w, err)
					return
				}
			}
		}
		it, err := s.create(c)
		if err != nil {
			fail(w, err)
			return
		}
		reply(w, 201, it)
	}))
	m.HandleFunc("GET /api/items/{id}", see(func(w http.ResponseWriter, r *http.Request, u *User, it Item) {
		it, doc, err := s.get(it.ID)
		if err != nil {
			fail(w, err)
			return
		}
		reply(w, 200, map[string]any{"item": it, "doc": doc})
	}))
	m.HandleFunc("PUT /api/items/{id}", change(func(w http.ResponseWriter, r *http.Request, u *User, was Item) {
		var c Change
		if !body(w, r, 40<<20, &c) {
			return
		}
		if u != nil && c.Project != nil && clean(*c.Project, 80) != was.Project {
			if err := u.into(clean(*c.Project, 80)); err != nil {
				fail(w, err)
				return
			}
			c.owner = u.ID // out of a project, it belongs to whoever took it
		}
		it, err := s.save(was.ID, c)
		if errors.Is(err, errConflict) {
			reply(w, 409, map[string]any{"error": err.Error(), "item": it})
			return
		}
		if err != nil {
			fail(w, err)
			return
		}
		reply(w, 200, it)
	}))
	move := func(in bool) http.HandlerFunc {
		return change(func(w http.ResponseWriter, r *http.Request, u *User, it Item) {
			it, err := s.bin(it.ID, in)
			if err != nil {
				fail(w, err)
				return
			}
			reply(w, 200, it)
		})
	}
	m.HandleFunc("DELETE /api/items/{id}", move(true))
	m.HandleFunc("POST /api/items/{id}/restore", move(false))
	m.HandleFunc("GET /api/items/{id}/versions", see(func(w http.ResponseWriter, r *http.Request, u *User, it Item) {
		reply(w, 200, s.versions(it.ID))
	}))
	m.HandleFunc("POST /api/items/{id}/versions", change(func(w http.ResponseWriter, r *http.Request, u *User, it Item) {
		l, err := s.keepNow(it.ID)
		if err != nil {
			fail(w, err)
			return
		}
		reply(w, 200, l)
	}))
	m.HandleFunc("GET /api/items/{id}/versions/{at}", see(func(w http.ResponseWriter, r *http.Request, u *User, it Item) {
		at, _ := strconv.ParseInt(r.PathValue("at"), 10, 64)
		doc, err := s.version(it.ID, at)
		if err != nil {
			fail(w, err)
			return
		}
		reply(w, 200, doc)
	}))
	m.HandleFunc("POST /api/projects/rename", in(func(w http.ResponseWriter, r *http.Request, u *User) {
		var a struct{ From, To string }
		if !body(w, r, 1<<16, &a) {
			return
		}
		a.To = clean(a.To, 80)
		if u != nil {
			switch {
			case !u.owns(a.From):
				reply(w, 403, msg{"error": "only the owner of a project can rename it"})
				return
			case a.To == "":
				fail(w, bad("the name is empty"))
				return
			case !strings.EqualFold(a.From, a.To) && (s.has(a.To) || x.acc.known(a.To)):
				fail(w, bad("there is already a project with this name on this server. Choose another"))
				return
			}
		}
		n, err := s.renameProject(a.From, a.To)
		if err == nil && u != nil {
			err = x.acc.renamed(a.From, a.To)
		}
		if err != nil {
			fail(w, err)
			return
		}
		reply(w, 200, map[string]int{"items": n})
	}))
	m.HandleFunc("PUT /api/items/{id}/files/{name}", change(func(w http.ResponseWriter, r *http.Request, u *User, it Item) {
		q := r.URL.Query()
		off, e1 := strconv.ParseInt(q.Get("offset"), 10, 64)
		total, e2 := strconv.ParseInt(q.Get("total"), 10, 64)
		if e1 != nil || e2 != nil {
			fail(w, bad("offset and total are needed"))
			return
		}
		it, err := s.upload(it.ID, r.PathValue("name"), q.Get("key"), off, total, http.MaxBytesReader(w, r.Body, 45<<20))
		if err != nil {
			fail(w, err)
			return
		}
		reply(w, 200, it)
	}))
	m.HandleFunc("GET /api/items/{id}/files/{name}", see(func(w http.ResponseWriter, r *http.Request, u *User, it Item) { serve(w, r, s) }))
	pack := func(w http.ResponseWriter, r *http.Request, u *User) {
		q := r.URL.Query()
		if q.Get("list") != "" {
			reply(w, 200, s.pack(q.Get("project"), q.Get("wav") != "", u.sees))
			return
		}
		sendPack(w, s, q.Get("project"), q.Get("wav") != "", u.sees)
	}
	m.HandleFunc("GET /api/pack", in(pack))
	m.HandleFunc("PUT /api/prefs/{name}", in(func(w http.ResponseWriter, r *http.Request, u *User) {
		var v json.RawMessage
		if !body(w, r, 1<<17, &v) {
			return
		}
		id := ""
		if u != nil {
			id = u.ID
		}
		p, err := s.pref(id, r.PathValue("name"), v)
		if err != nil {
			fail(w, err)
			return
		}
		reply(w, 200, p)
	}))
	hub.routes(m, x)
	if x.settings != nil {
		x.settings.routes(m)
		hub.doorRoutes(m, x.settings)
	}
	if x.acc != nil { // strangers may reach this server: no routes for agents, who need no login
		x.acc.routes(m)
		return http.NewCrossOriginProtection().Handler(m)
	}
	m.HandleFunc("GET /agent/pack", func(w http.ResponseWriter, r *http.Request) { pack(w, r, nil) })

	// Agents: finished sounds and music only, and nothing here changes what the user made.
	m.HandleFunc("GET /agent/list", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		reply(w, 200, s.list(func(it *Item) bool {
			if it.Deleted != nil || len(it.Files) == 0 || it.Kind != "sound" && it.Kind != "music" {
				return false
			}
			if p := q.Get("project"); p != "" && !strings.EqualFold(p, it.Project) {
				return false
			}
			if k := q.Get("kind"); k != "" && k != it.Kind {
				return false
			}
			for _, t := range q["tag"] {
				if !slices.Contains(it.Tags, strings.ToLower(t)) {
					return false
				}
			}
			n := strings.ToLower(q.Get("q"))
			return n == "" || strings.Contains(strings.ToLower(it.Name), n) || it.ID == n
		}))
	})
	m.HandleFunc("GET /agent/file/{id}/{name}", func(w http.ResponseWriter, r *http.Request) {
		if it, _, err := s.get(r.PathValue("id")); err != nil || it.Deleted != nil || it.Kind != "sound" && it.Kind != "music" {
			fail(w, errNotFound)
			return
		}
		serve(w, r, s)
	})
	m.HandleFunc("GET /agent/requests", func(w http.ResponseWriter, r *http.Request) {
		type answered struct {
			Request
			Song string `json:"song,omitempty"` // it was answered with a song that has no finished file yet
		}
		out := []answered{}
		for _, q := range s.asked(r.URL.Query().Get("project")) {
			a := answered{Request: q}
			if it, _, err := s.get(q.Item); q.Item != "" && err == nil && it.Kind == "song" {
				a.Song = it.Name
			}
			out = append(out, a)
		}
		reply(w, 200, out)
	})
	m.HandleFunc("POST /agent/request", func(w http.ResponseWriter, r *http.Request) {
		var q Request
		if !body(w, r, 1<<16, &q) {
			return
		}
		q, err := s.ask(q)
		if err != nil {
			fail(w, err)
			return
		}
		reply(w, 201, q)
	})
	m.HandleFunc("GET /agent/backup", func(w http.ResponseWriter, r *http.Request) { backup(w, s) })
	return http.NewCrossOriginProtection().Handler(m)
}

// backup streams the whole library as a tar. Files are replaced, never changed in place, so each one is whole.
func backup(w http.ResponseWriter, s *Store) {
	w.Header().Set("Content-Type", "application/x-tar")
	t := tar.NewWriter(w)
	err := filepath.WalkDir(s.dir, func(p string, d fs.DirEntry, err error) error {
		if errors.Is(err, fs.ErrNotExist) {
			return nil
		}
		if err != nil || !d.Type().IsRegular() || strings.HasPrefix(d.Name(), ".") {
			return err
		}
		f, err := os.Open(p)
		if errors.Is(err, fs.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		defer f.Close()
		st, err := f.Stat()
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(s.dir, p)
		if err != nil {
			return err
		}
		if err = t.WriteHeader(&tar.Header{Name: filepath.ToSlash(rel), Mode: 0o640, Size: st.Size(), ModTime: st.ModTime()}); err != nil {
			return err
		}
		_, err = io.CopyN(t, f, st.Size())
		return err
	})
	if err == nil {
		err = t.Close()
	}
	if err != nil { // a cut connection tells the reader that the copy is not whole
		log.Print("backup: ", err)
		panic(http.ErrAbortHandler)
	}
}

// manifestAddr is the address the manifest beside it names, so that a copy of the folder with
// another port in it runs beside this one; without a manifest, Fragor's own.
func manifestAddr(file string) string {
	raw, _ := os.ReadFile(file)
	for _, line := range strings.Split(string(raw), "\n") {
		if a, ok := strings.CutPrefix(line, "backend:"); ok && strings.HasPrefix(strings.TrimSpace(a), "127.0.0.1:") {
			return strings.TrimSpace(a)
		}
	}
	return "127.0.0.1:8105"
}
