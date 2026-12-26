package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"
)

// File is one stored file of an item.
type File struct {
	Name string `json:"name"`
	Size int64  `json:"size"`
	Sum  string `json:"sum"`
}

// Item is anything in the library. Kinds: song, sound, music, sample, inst.
type Item struct {
	ID      string          `json:"id"`
	Kind    string          `json:"kind"`
	Name    string          `json:"name"`
	Project string          `json:"project"`
	Owner   string          `json:"owner,omitempty"` // the account that made it, on a server with accounts
	Tags    []string        `json:"tags"`
	Rev     int             `json:"rev"`
	Created time.Time       `json:"created"`
	Updated time.Time       `json:"updated"`
	Deleted *time.Time      `json:"deleted,omitempty"`
	Files   []File          `json:"files"`
	Data    json.RawMessage `json:"data,omitempty"` // small facts for lists: length, recipe, the song an export came from
}

// Request is an entry of the to-do list: something to make, written down by the user or asked for by an agent.
type Request struct {
	ID      string    `json:"id"`
	Project string    `json:"project"`
	Kind    string    `json:"kind"`
	Name    string    `json:"name"`
	Note    string    `json:"note"`
	Max     float64   `json:"max,omitempty"`        // longest it may be, in seconds
	Count   int       `json:"variations,omitempty"` // how many variations
	From    string    `json:"from"`                 // the agent's folder, or who wrote it on a server with accounts
	Status  string    `json:"status"`               // open, done, declined
	Prio    int       `json:"priority,omitempty"`   // -1 low, 0 normal, 1 high
	Owner   string    `json:"owner,omitempty"`      // the account that wrote it
	Item    string    `json:"item,omitempty"`
	Reply   string    `json:"reply,omitempty"`
	Created time.Time `json:"created"`
	Updated time.Time `json:"updated"`
}

var (
	errNotFound = errors.New("not found")
	errConflict = errors.New("changed elsewhere since it was opened")
	errBad      = errors.New("bad request")
	kinds       = []string{"song", "sound", "music", "sample", "inst", "preset", "pattern"}
	idRe        = regexp.MustCompile(`^[a-f0-9]{16}$`)
	prefRe      = regexp.MustCompile(`^[a-z]{1,20}$`)
	fileRe      = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._ -]{0,120}\.(wav|ogg|mp3|frgi)$`)
)

const (
	binDays  = 30
	maxFile  = 600 << 20
	maxTotal = 30 << 30
)

func bad(f string, a ...any) error { return fmt.Errorf("%w: %s", errBad, fmt.Sprintf(f, a...)) }

// Store keeps every item in its own folder, items/<id>/, with item.json, doc.json and versions/ (songs) and files/.
type Store struct {
	mu       sync.Mutex
	dir      string
	items    map[string]*Item
	requests []*Request
	prefs    map[string]map[string]json.RawMessage // favourites and the like: by account ("" without accounts), then by name
	now      func() time.Time
	live     map[string]bool  // songs that a session is saving; nobody else may
	keptAt   map[string]int64 // when a version of a song was last kept, in milliseconds
}

func openStore(dir string) (*Store, error) {
	s := &Store{dir: dir, items: map[string]*Item{}, prefs: map[string]map[string]json.RawMessage{}, now: time.Now, keptAt: map[string]int64{}, live: map[string]bool{}}
	if err := os.MkdirAll(filepath.Join(dir, "items"), 0o750); err != nil {
		return nil, err
	}
	es, err := os.ReadDir(filepath.Join(dir, "items"))
	if err != nil {
		return nil, err
	}
	for _, e := range es {
		if !idRe.MatchString(e.Name()) {
			continue
		}
		b, err := os.ReadFile(s.path(e.Name(), "item.json"))
		if errors.Is(err, os.ErrNotExist) {
			continue // a create that was cut off
		}
		var it Item
		if err == nil {
			err = json.Unmarshal(b, &it)
		}
		if err != nil {
			return nil, fmt.Errorf("item %s: %w", e.Name(), err)
		}
		s.items[it.ID] = &it
	}
	b, err := os.ReadFile(filepath.Join(dir, "requests.json"))
	if err == nil {
		err = json.Unmarshal(b, &s.requests)
	}
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, fmt.Errorf("requests: %w", err)
	}
	if _, err := s.pref("", "", nil); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *Store) path(id string, p ...string) string {
	return filepath.Join(append([]string{s.dir, "items", id}, p...)...)
}

func newID() string { b := make([]byte, 8); _, _ = rand.Read(b); return hex.EncodeToString(b) }

// writeFile replaces a file in one step, so a power cut leaves the old or the new one, never half of it.
func writeFile(path string, b []byte) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".new-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(b); err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

func writeJSONFile(path string, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return writeFile(path, b)
}

func clean(s string, max int) string {
	s = strings.TrimSpace(strings.Map(func(r rune) rune {
		if r < 32 && r != '\n' || r == 127 {
			return ' '
		}
		return r
	}, s))
	if r := []rune(s); len(r) > max {
		s = string(r[:max])
	}
	return s
}

func cleanTags(in []string) []string {
	out := []string{}
	for _, t := range in {
		t = strings.ToLower(clean(t, 40))
		if t != "" && !slices.Contains(out, t) && len(out) < 30 {
			out = append(out, t)
		}
	}
	return out
}

// Change is what the browser sends to create or save an item. Nil fields stay as they are.
type Change struct {
	Kind    string          `json:"kind"`
	Rev     int             `json:"rev"`
	Name    *string         `json:"name"`
	Project *string         `json:"project"`
	Tags    *[]string       `json:"tags"`
	Data    json.RawMessage `json:"data"`
	Doc     json.RawMessage `json:"doc"`
	Files   *[]string       `json:"files"` // the files to keep; others are removed
	owner   string          // set by the server only
}

func (s *Store) apply(it *Item, c Change) (Item, error) {
	n := *it
	if c.Name != nil {
		if n.Name = clean(*c.Name, 120); n.Name == "" {
			return n, bad("the name is empty")
		}
	}
	if c.Project != nil {
		n.Project = clean(*c.Project, 80)
	}
	if c.owner != "" {
		n.Owner = c.owner
	}
	if c.Tags != nil {
		n.Tags = cleanTags(*c.Tags)
	}
	if c.Data != nil {
		if len(c.Data) > 256<<10 {
			return n, bad("data is too large")
		}
		n.Data = c.Data
	}
	var drop []string
	if c.Files != nil {
		n.Files = []File{}
		for _, f := range it.Files {
			if slices.Contains(*c.Files, f.Name) {
				n.Files = append(n.Files, f)
			} else {
				drop = append(drop, f.Name)
			}
		}
	}
	if c.Doc != nil {
		if it.Kind == "song" && it.Rev > 0 {
			if err := s.keepVersion(it, false); err != nil {
				return n, err
			}
		}
		if err := writeFile(s.path(n.ID, "doc.json"), c.Doc); err != nil {
			return n, err
		}
	}
	n.Rev++
	n.Updated = s.now().UTC()
	if err := writeJSONFile(s.path(n.ID, "item.json"), n); err != nil {
		return n, err
	}
	for _, f := range drop {
		_ = os.Remove(s.path(n.ID, "files", f))
	}
	*it = n
	return n, nil
}

func (s *Store) create(c Change) (Item, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !slices.Contains(kinds, c.Kind) {
		return Item{}, bad("unknown kind %q", c.Kind)
	}
	if c.Name == nil {
		return Item{}, bad("the name is empty")
	}
	it := &Item{ID: newID(), Kind: c.Kind, Tags: []string{}, Files: []File{}, Created: s.now().UTC()}
	if err := os.MkdirAll(s.path(it.ID, "files"), 0o750); err != nil {
		return Item{}, err
	}
	n, err := s.apply(it, c)
	if err != nil {
		_ = os.RemoveAll(s.path(it.ID))
		return Item{}, err
	}
	s.items[it.ID] = it
	return n, nil
}

func (s *Store) save(id string, c Change) (Item, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	it := s.items[id]
	if it == nil || it.Deleted != nil {
		return Item{}, errNotFound
	}
	if c.Rev != it.Rev || s.live[id] {
		return *it, errConflict
	}
	return s.apply(it, c)
}

// lock reserves a song for a session, or frees it. False if another session has it.
func (s *Store) lock(id string, on bool) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if on && s.live[id] {
		return false
	}
	if on {
		s.live[id] = true
	} else {
		delete(s.live, id)
	}
	return true
}

// saveLive saves a song for the session that has it.
func (s *Store) saveLive(id string, c Change) (Item, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	it := s.items[id]
	if it == nil {
		return Item{}, errNotFound
	}
	return s.apply(it, c)
}

func (s *Store) get(id string) (Item, json.RawMessage, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	it := s.items[id]
	if it == nil {
		return Item{}, nil, errNotFound
	}
	b, err := os.ReadFile(s.path(id, "doc.json"))
	if errors.Is(err, os.ErrNotExist) {
		err = nil
	}
	return *it, b, err
}

// bin moves an item to the bin, or back out of it.
func (s *Store) bin(id string, in bool) (Item, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	it := s.items[id]
	if it == nil {
		return Item{}, errNotFound
	}
	if s.live[id] {
		return *it, bad("this song is open in a session")
	}
	n := *it
	n.Deleted = nil
	if in {
		t := s.now().UTC()
		n.Deleted = &t
	}
	if err := writeJSONFile(s.path(id, "item.json"), n); err != nil {
		return n, err
	}
	*it = n
	return n, nil
}

// sweep removes what has been in the bin for longer than binDays.
func (s *Store) sweep() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for id, it := range s.items {
		if it.Deleted != nil && s.now().Sub(*it.Deleted) > binDays*24*time.Hour {
			if os.RemoveAll(s.path(id)) == nil {
				delete(s.items, id)
			}
		}
	}
}

func (s *Store) list(ok func(*Item) bool) []Item {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []Item{}
	for _, it := range s.items {
		if ok(it) {
			out = append(out, *it)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Updated.After(out[j].Updated) })
	return out
}

// upload adds one part of a file. The parts come in order; the last one puts the file in place.
func (s *Store) upload(id, name, key string, off, total int64, r io.Reader) (Item, error) {
	if !fileRe.MatchString(name) {
		return Item{}, bad("a file name may have letters, digits, spaces, dots and dashes, and end in .wav, .ogg, .mp3 or .frgi")
	}
	if !idRe.MatchString(key) || off < 0 || total <= 0 || total > maxFile || off > total {
		return Item{}, bad("wrong upload position or size")
	}
	s.mu.Lock()
	it := s.items[id]
	var used int64
	for _, x := range s.items {
		for _, f := range x.Files {
			used += f.Size
		}
	}
	s.mu.Unlock()
	if it == nil {
		return Item{}, errNotFound
	}
	if used+total > maxTotal {
		return Item{}, bad("the library is full (30 GB): empty the bin or delete something")
	}
	part := s.path(id, ".part-"+key)
	f, err := os.OpenFile(part, os.O_CREATE|os.O_RDWR, 0o640)
	if err != nil {
		return Item{}, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return Item{}, err
	}
	if st.Size() < off {
		return Item{}, bad("a part is missing: the file has %d bytes, not %d", st.Size(), off)
	}
	if _, err = f.Seek(off, io.SeekStart); err != nil {
		return Item{}, err
	}
	n, err := io.Copy(f, io.LimitReader(r, total-off))
	if err != nil {
		return Item{}, err
	}
	if off+n < total {
		s.mu.Lock()
		defer s.mu.Unlock()
		return *it, nil
	}
	h := sha256.New()
	if _, err = f.Seek(0, io.SeekStart); err == nil {
		_, err = io.Copy(h, f)
	}
	if err == nil {
		err = f.Sync()
	}
	if err != nil {
		return Item{}, err
	}
	f.Close()
	s.mu.Lock()
	defer s.mu.Unlock()
	if err = os.Rename(part, s.path(id, "files", name)); err != nil {
		return Item{}, err
	}
	c := *it
	c.Files = slices.DeleteFunc(slices.Clone(it.Files), func(x File) bool { return x.Name == name })
	c.Files = append(c.Files, File{Name: name, Size: total, Sum: hex.EncodeToString(h.Sum(nil))})
	sort.Slice(c.Files, func(i, j int) bool { return c.Files[i].Name < c.Files[j].Name })
	c.Updated = s.now().UTC()
	if err = writeJSONFile(s.path(id, "item.json"), c); err != nil {
		return c, err
	}
	*it = c
	return c, nil
}

// file gives the path of a stored file, only if the item really lists it.
func (s *Store) file(id, name string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	it := s.items[id]
	if it == nil || !slices.ContainsFunc(it.Files, func(f File) bool { return f.Name == name }) {
		return "", errNotFound
	}
	return s.path(id, "files", name), nil
}

func (s *Store) saveRequests(rs []*Request) error {
	if err := writeJSONFile(filepath.Join(s.dir, "requests.json"), rs); err != nil {
		return err
	}
	s.requests = rs
	return nil
}

// What an entry of the to-do list may be for. Fragor 0.5 knew the first two.
var requestKinds = []string{"sound", "music", "ambience", "voice", "other"}

func (r *Request) tidy() error {
	r.Project, r.Name, r.Note, r.From, r.Reply = clean(r.Project, 80), clean(r.Name, 120), clean(r.Note, 2000), clean(r.From, 80), clean(r.Reply, 500)
	if r.Name == "" {
		return bad("say what is to be made")
	}
	if !slices.Contains(requestKinds, r.Kind) {
		r.Kind = "sound"
	}
	r.Max, r.Count, r.Prio = min(max(r.Max, 0), 600), min(max(r.Count, 0), 10), min(max(r.Prio, -1), 1)
	return nil
}

// ask is how agents add an entry. Asking twice for the same gives the one that is waiting.
func (s *Store) ask(r Request) (Request, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := r.tidy(); err != nil || r.Project == "" {
		return r, bad("a request needs a project and a name")
	}
	open := 0
	for _, x := range s.requests {
		if x.Status == "open" {
			open++
			if x.Project == r.Project && strings.EqualFold(x.Name, r.Name) {
				return *x, nil
			}
		}
	}
	if open >= 200 {
		return r, bad("200 requests are already waiting")
	}
	r.Owner = ""
	return s.addRequest(r)
}

// note is how people add one.
func (s *Store) note(r Request) (Request, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := r.tidy(); err != nil {
		return r, err
	}
	if len(s.requests) >= 5000 {
		return r, bad("the to-do list is full. Delete some finished entries first")
	}
	return s.addRequest(r)
}

func (s *Store) addRequest(r Request) (Request, error) {
	r.ID, r.Status, r.Item, r.Reply, r.Created = newID(), "open", "", "", s.now().UTC()
	r.Updated = r.Created
	return r, s.saveRequests(append(slices.Clone(s.requests), &r))
}

func (s *Store) request(id string) (Request, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if i := slices.IndexFunc(s.requests, func(r *Request) bool { return r.ID == id }); i >= 0 {
		return *s.requests[i], nil
	}
	return Request{}, errNotFound
}

// RequestChange holds what is to be different. Nil fields stay as they are.
type RequestChange struct {
	Status, Item, Reply, Project, Kind, Name, Note *string
	Max                                            *float64
	Variations, Priority                           *int
}

func (s *Store) changeRequest(id string, c RequestChange) (Request, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := slices.IndexFunc(s.requests, func(r *Request) bool { return r.ID == id })
	if i < 0 {
		return Request{}, errNotFound
	}
	n := *s.requests[i]
	for _, x := range []struct{ to, from *string }{{&n.Item, c.Item}, {&n.Reply, c.Reply}, {&n.Project, c.Project}, {&n.Kind, c.Kind}, {&n.Name, c.Name}, {&n.Note, c.Note}} {
		if x.from != nil {
			*x.to = *x.from
		}
	}
	if c.Max != nil {
		n.Max = *c.Max
	}
	if c.Variations != nil {
		n.Count = *c.Variations
	}
	if c.Priority != nil {
		n.Prio = *c.Priority
	}
	if c.Status != nil {
		if !slices.Contains([]string{"open", "done", "declined"}, *c.Status) {
			return Request{}, bad("unknown status %q", *c.Status)
		}
		n.Status = *c.Status
	}
	if n.Status == "open" { // opened again: nothing answers it any more
		n.Item, n.Reply = "", ""
	}
	if n.Item != s.requests[i].Item && n.Item != "" && s.items[n.Item] == nil {
		return Request{}, bad("there is no such sound")
	}
	if err := n.tidy(); err != nil {
		return Request{}, err
	}
	n.Updated = s.now().UTC()
	rs := slices.Clone(s.requests)
	rs[i] = &n
	return n, s.saveRequests(rs)
}

func (s *Store) dropRequest(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	rs := slices.DeleteFunc(slices.Clone(s.requests), func(r *Request) bool { return r.ID == id })
	if len(rs) == len(s.requests) {
		return errNotFound
	}
	return s.saveRequests(rs)
}

func (s *Store) asked(project string) []Request {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []Request{}
	for i := len(s.requests) - 1; i >= 0; i-- {
		if r := s.requests[i]; project == "" || strings.EqualFold(r.Project, project) {
			out = append(out, *r)
		}
	}
	return out
}

// pref returns every preference of an account, after changing one if name is given.
func (s *Store) pref(account, name string, v json.RawMessage) (map[string]json.RawMessage, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	file := "prefs.json"
	if account != "" {
		file = "prefs-" + account + ".json"
	}
	if s.prefs[account] == nil {
		l := map[string]json.RawMessage{}
		if b, err := os.ReadFile(filepath.Join(s.dir, file)); err == nil {
			if err := json.Unmarshal(b, &l); err != nil {
				return nil, fmt.Errorf("prefs: %w", err)
			}
		} else if !errors.Is(err, os.ErrNotExist) {
			return nil, err
		}
		s.prefs[account] = l
	}
	if name != "" {
		if !prefRe.MatchString(name) || len(v) > 64<<10 || !json.Valid(v) || len(s.prefs[account]) > 50 {
			return nil, bad("not a preference")
		}
		n := maps.Clone(s.prefs[account])
		n[name] = v
		if err := writeJSONFile(filepath.Join(s.dir, file), n); err != nil {
			return nil, err
		}
		s.prefs[account] = n
	}
	return s.prefs[account], nil // replaced on every change, never written to
}
