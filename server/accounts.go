package main

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

// Accounts exist only on a dedicated server. A project belongs to whoever made it and is theirs alone until they share
// it, to look at or to work on. What is in no project belongs to one person and is never shared.

const (
	rounds    = 600_000 // of PBKDF2 with SHA-256
	loginDays = 30
	minPass   = 8
	canView   = "view"
	canEdit   = "edit"
)

type Account struct {
	ID    string    `json:"id"`
	Name  string    `json:"name"`
	Admin bool      `json:"admin"`
	Off   bool      `json:"off,omitempty"` // may not sign in
	Salt  []byte    `json:"salt"`
	Hash  []byte    `json:"hash"`
	Made  time.Time `json:"made"`
}

type Project struct {
	Name   string            `json:"name"`
	Owner  string            `json:"owner"`
	People map[string]string `json:"people"` // account id: view or edit
}

type Login struct {
	Sum     string    `json:"sum"` // of the cookie, so the file alone lets nobody in
	Account string    `json:"account"`
	Until   time.Time `json:"until"`
}

type Accounts struct {
	mu       sync.Mutex
	file     string
	read     time.Time // when the file was written that we know
	People   []*Account
	Projects []*Project
	Logins   []*Login
	Guests   bool // people without an account may join sessions with an invite

	setup   string // the code for making the first account, while there is none
	store   *Store
	secure  bool // cookies only over https
	proxy   bool
	tries   *throttle
	hashing chan struct{}
	refs    map[string]songUses
	onOff   func(id string) // somebody lost their account
}

type songUses struct {
	rev int
	ids []string
}

func openAccounts(s *Store) (*Accounts, error) {
	a := &Accounts{file: filepath.Join(s.dir, "accounts.json"), store: s, tries: newThrottle(10, 5*time.Minute), hashing: make(chan struct{}, 2), refs: map[string]songUses{}, onOff: func(string) {}}
	if err := a.load(); err != nil {
		return nil, err
	}
	if len(a.People) == 0 {
		c := newCode()
		a.setup = c[:4] + "-" + c[4:]
	}
	return a, nil
}

func (a *Accounts) load() error {
	st, err := os.Stat(a.file)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if st.ModTime().Equal(a.read) {
		return nil
	}
	b, err := os.ReadFile(a.file)
	if err != nil {
		return err
	}
	var f Accounts
	if err := json.Unmarshal(b, &f); err != nil {
		return err
	}
	a.People, a.Projects, a.Logins, a.Guests, a.read = f.People, f.Projects, f.Logins, f.Guests, st.ModTime()
	return nil
}

func (a *Accounts) save() error {
	err := writeJSONFile(a.file, map[string]any{"People": a.People, "Projects": a.Projects, "Logins": a.Logins, "Guests": a.Guests})
	if st, e := os.Stat(a.file); e == nil {
		a.read = st.ModTime()
	}
	return err
}

func hashed(pass string, salt []byte) []byte {
	b, _ := pbkdf2.Key(sha256.New, pass, salt, rounds, 32)
	return b
}

func (p *Account) setPassword(pass string) error {
	if len([]rune(pass)) < minPass {
		return bad("a password needs at least %d characters", minPass)
	}
	if len(pass) > 200 {
		return bad("this password is too long")
	}
	p.Salt = make([]byte, 16)
	_, _ = rand.Read(p.Salt)
	p.Hash = hashed(pass, p.Salt)
	return nil
}

func (a *Accounts) byID(id string) *Account {
	if i := slices.IndexFunc(a.People, func(p *Account) bool { return p.ID == id }); i >= 0 {
		return a.People[i]
	}
	return nil
}

func (a *Accounts) byName(n string) *Account {
	if i := slices.IndexFunc(a.People, func(p *Account) bool { return strings.EqualFold(p.Name, strings.TrimSpace(n)) }); i >= 0 {
		return a.People[i]
	}
	return nil
}

func (a *Accounts) add(name, pass string, admin bool) (*Account, error) {
	name = strings.ReplaceAll(clean(name, 24), "\n", " ")
	if name == "" {
		return nil, bad("the name is empty")
	}
	if a.byName(name) != nil {
		return nil, bad("this name is taken")
	}
	p := &Account{ID: newID(), Name: name, Admin: admin, Made: time.Now().UTC()}
	if err := p.setPassword(pass); err != nil {
		return nil, err
	}
	a.People = append(a.People, p)
	return p, nil
}

// project finds the record of a project. Names that differ only in case are one project here.
func (a *Accounts) project(name string) *Project {
	if i := slices.IndexFunc(a.Projects, func(p *Project) bool { return strings.EqualFold(p.Name, name) }); i >= 0 {
		return a.Projects[i]
	}
	return nil
}

func (a *Accounts) known(project string) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.project(project) != nil
}

func sumOf(s string) string { h := sha256.Sum256([]byte(s)); return hex.EncodeToString(h[:]) }

// User is who sent a request. Nil means a Fragor without accounts, where everything is allowed.
type User struct {
	ID, Name string
	Admin    bool
	acc      *Accounts
}

const cookieName = "fragor_login"

func (a *Accounts) user(r *http.Request) *User {
	c, err := r.Cookie(cookieName)
	if err != nil {
		return nil
	}
	sum := sumOf(c.Value)
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, l := range a.Logins {
		if subtle.ConstantTimeCompare([]byte(l.Sum), []byte(sum)) == 1 && time.Now().Before(l.Until) {
			if p := a.byID(l.Account); p != nil && !p.Off {
				return &User{p.ID, p.Name, p.Admin, a}
			}
		}
	}
	return nil
}

func (a *Accounts) signIn(w http.ResponseWriter, r *http.Request, id string) error {
	t := secret()
	a.Logins = slices.DeleteFunc(a.Logins, func(l *Login) bool { return time.Now().After(l.Until) })
	a.Logins = append(a.Logins, &Login{sumOf(t), id, time.Now().Add(loginDays * 24 * time.Hour).UTC()})
	if err := a.save(); err != nil {
		return err
	}
	secure := a.secure || r.TLS != nil || a.proxy && r.Header.Get("X-Forwarded-Proto") == "https"
	http.SetCookie(w, &http.Cookie{Name: cookieName, Value: t, Path: "/", MaxAge: loginDays * 86400, HttpOnly: true, Secure: secure, SameSite: http.SameSiteLaxMode})
	return nil
}

// right tells what somebody may do in a project: nothing, look or edit.
func (u *User) right(project, owner string) string {
	a := u.acc
	if project == "" {
		if owner == u.ID || owner == "" && u.Admin {
			return canEdit
		}
		return ""
	}
	p := a.project(project)
	switch {
	case p == nil && (owner == u.ID || u.Admin): // from before there were accounts
		return canEdit
	case p == nil:
		return ""
	case p.Owner == u.ID:
		return canEdit
	}
	return p.People[u.ID]
}

func (u *User) edits(it Item) bool {
	if u == nil {
		return true
	}
	u.acc.mu.Lock()
	defer u.acc.mu.Unlock()
	return u.right(it.Project, it.Owner) == canEdit
}

func (u *User) sees(it Item) bool {
	if u == nil {
		return true
	}
	u.acc.mu.Lock()
	ok := u.right(it.Project, it.Owner) != ""
	u.acc.mu.Unlock()
	return ok || it.Kind != "song" && u.acc.used(u)[it.ID]
}

// used lists the sounds that the songs and saved patterns somebody may open are made of, wherever those sounds are kept.
func (a *Accounts) used(u *User) map[string]bool {
	songs := a.store.list(func(it *Item) bool { return (it.Kind == "song" || it.Kind == "pattern") && it.Deleted == nil })
	out := map[string]bool{}
	for _, it := range songs {
		a.mu.Lock()
		ok, have := u.right(it.Project, it.Owner) != "", a.refs[it.ID]
		a.mu.Unlock()
		if !ok {
			continue
		}
		if have.rev != it.Rev {
			_, doc, err := a.store.get(it.ID)
			var song obj
			have = songUses{rev: it.Rev}
			if err == nil && json.Unmarshal(doc, &song) == nil {
				have.ids = songRefs(song)
			}
			a.mu.Lock()
			a.refs[it.ID] = have
			a.mu.Unlock()
		}
		for _, id := range have.ids {
			out[id] = true
		}
	}
	return out
}

// into checks that somebody may put things into a project. A new project becomes theirs.
func (u *User) into(project string) error {
	if u == nil || project == "" {
		return nil
	}
	a := u.acc
	a.mu.Lock()
	defer a.mu.Unlock()
	p := a.project(project)
	if p == nil {
		if a.store.has(project) && !u.Admin {
			return bad("there is already a project with this name on this server. Choose another")
		}
		a.Projects = append(a.Projects, &Project{Name: project, Owner: u.ID, People: map[string]string{}})
		return a.save()
	}
	switch u.right(p.Name, "") {
	case canEdit:
		if p.Name != project {
			return bad("this project is written %q", p.Name)
		}
		return nil
	case canView:
		return bad("you may look at this project, not change it")
	}
	return bad("there is already a project with this name on this server. Choose another")
}

func (s *Store) has(project string) bool {
	return len(s.list(func(it *Item) bool { return strings.EqualFold(it.Project, project) })) > 0
}

// owns tells whether somebody may share, rename or see the people of a project.
func (u *User) owns(project string) bool {
	if u == nil {
		return true
	}
	u.acc.mu.Lock()
	defer u.acc.mu.Unlock()
	p := u.acc.project(project)
	return p != nil && p.Owner == u.ID || p == nil && u.Admin
}

type personOut struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Admin bool   `json:"admin,omitempty"`
	Off   bool   `json:"off,omitempty"`
}

func (a *Accounts) routes(m *http.ServeMux) {
	in := func(f func(http.ResponseWriter, *http.Request, *User)) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if u := a.user(r); u != nil {
				f(w, r, u)
			} else {
				reply(w, 401, msg{"error": "sign in first"})
			}
		}
	}
	admin := func(f func(http.ResponseWriter, *http.Request, *User)) http.HandlerFunc {
		return in(func(w http.ResponseWriter, r *http.Request, u *User) {
			if !u.Admin {
				reply(w, 403, msg{"error": "only an administrator may do this"})
				return
			}
			f(w, r, u)
		})
	}
	slowly := func(w http.ResponseWriter, keys ...string) bool {
		for _, k := range keys {
			if !a.tries.ok(k, false) {
				reply(w, 429, msg{"error": "too many tries. Wait a few minutes"})
				return false
			}
		}
		return true
	}
	missed := func(keys ...string) {
		for _, k := range keys {
			a.tries.ok(k, true)
		}
	}
	m.HandleFunc("POST /api/setup", func(w http.ResponseWriter, r *http.Request) {
		var q struct{ Code, Name, Password string }
		from := "setup " + addressOf(r, a.proxy)
		if !body(w, r, 1<<12, &q) || !slowly(w, from) {
			return
		}
		a.mu.Lock()
		defer a.mu.Unlock()
		if len(a.People) > 0 {
			reply(w, 400, msg{"error": "this server has been set up already"})
			return
		}
		if c := tidyCode(q.Code); c == "" || c != tidyCode(a.setup) {
			missed(from)
			reply(w, 400, msg{"error": "that is not the setup code. It is in the server's log"})
			return
		}
		p, err := a.add(q.Name, q.Password, true)
		if err == nil {
			err = a.signIn(w, r, p.ID)
		}
		if err != nil {
			fail(w, err)
			return
		}
		a.setup = ""
		reply(w, 201, msg{"ok": true})
	})
	m.HandleFunc("POST /api/login", func(w http.ResponseWriter, r *http.Request) {
		var q struct{ Name, Password string }
		if !body(w, r, 1<<12, &q) || len(q.Password) > 200 {
			return
		}
		from, name := "from "+addressOf(r, a.proxy), "name "+strings.ToLower(clean(q.Name, 24))
		if !slowly(w, from, name) {
			return
		}
		a.mu.Lock()
		_ = a.load() // `fragor password` may have changed it
		p := a.byName(q.Name)
		salt, want := []byte("nobody"), []byte{}
		if p != nil {
			salt, want = p.Salt, p.Hash
		}
		a.mu.Unlock()
		a.hashing <- struct{}{} // hashing is dear on purpose; two at a time leave room for the music
		got := hashed(q.Password, salt)
		<-a.hashing
		a.mu.Lock()
		defer a.mu.Unlock()
		if subtle.ConstantTimeCompare(got, want) != 1 || p == nil || p.Off {
			missed(from, name)
			reply(w, 403, msg{"error": "the name or the password is wrong"})
			return
		}
		if err := a.signIn(w, r, p.ID); err != nil {
			fail(w, err)
			return
		}
		reply(w, 200, msg{"ok": true})
	})
	m.HandleFunc("POST /api/logout", in(func(w http.ResponseWriter, r *http.Request, u *User) {
		c, _ := r.Cookie(cookieName)
		a.mu.Lock()
		defer a.mu.Unlock()
		a.Logins = slices.DeleteFunc(a.Logins, func(l *Login) bool { return l.Sum == sumOf(c.Value) })
		http.SetCookie(w, &http.Cookie{Name: cookieName, Path: "/", MaxAge: -1, HttpOnly: true})
		if err := a.save(); err != nil {
			fail(w, err)
			return
		}
		reply(w, 200, msg{"ok": true})
	}))
	m.HandleFunc("PUT /api/me/password", in(func(w http.ResponseWriter, r *http.Request, u *User) {
		var q struct{ Old, New string }
		if !body(w, r, 1<<12, &q) || !slowly(w, "name "+strings.ToLower(u.Name)) {
			return
		}
		a.mu.Lock()
		defer a.mu.Unlock()
		p := a.byID(u.ID)
		if len(q.Old) > 200 || subtle.ConstantTimeCompare(hashed(q.Old, p.Salt), p.Hash) != 1 {
			missed("name " + strings.ToLower(u.Name))
			reply(w, 403, msg{"error": "the old password is wrong"})
			return
		}
		err := p.setPassword(q.New)
		if err == nil { // other computers have to sign in again
			a.Logins = slices.DeleteFunc(a.Logins, func(l *Login) bool { return l.Account == u.ID })
			err = a.signIn(w, r, u.ID)
		}
		if err != nil {
			fail(w, err)
			return
		}
		reply(w, 200, msg{"ok": true})
	}))
	m.HandleFunc("GET /api/people", in(func(w http.ResponseWriter, r *http.Request, u *User) {
		a.mu.Lock()
		defer a.mu.Unlock()
		out := []personOut{}
		for _, p := range a.People {
			if u.Admin {
				out = append(out, personOut{p.ID, p.Name, p.Admin, p.Off})
			} else if !p.Off {
				out = append(out, personOut{ID: p.ID, Name: p.Name})
			}
		}
		reply(w, 200, out)
	}))
	m.HandleFunc("POST /api/people", admin(func(w http.ResponseWriter, r *http.Request, u *User) {
		var q struct {
			Name, Password string
			Admin          bool
		}
		if !body(w, r, 1<<12, &q) {
			return
		}
		a.mu.Lock()
		defer a.mu.Unlock()
		p, err := a.add(q.Name, q.Password, q.Admin)
		if err == nil {
			err = a.save()
		}
		if err != nil {
			fail(w, err)
			return
		}
		reply(w, 201, personOut{p.ID, p.Name, p.Admin, p.Off})
	}))
	m.HandleFunc("PUT /api/people/{id}", admin(func(w http.ResponseWriter, r *http.Request, u *User) {
		var q struct {
			Password   string
			Admin, Off *bool
		}
		if !body(w, r, 1<<12, &q) {
			return
		}
		a.mu.Lock()
		p := a.byID(r.PathValue("id"))
		var err error
		switch {
		case p == nil:
			err = errNotFound
		case p.ID == u.ID && (q.Off != nil || q.Admin != nil):
			err = bad("another administrator has to do this for you")
		case q.Password != "":
			err = p.setPassword(q.Password)
		}
		cut := false
		if err == nil {
			if q.Admin != nil {
				p.Admin = *q.Admin
			}
			if q.Off != nil {
				p.Off = *q.Off
			}
			if cut = q.Password != "" && p.ID != u.ID || p.Off; cut {
				a.Logins = slices.DeleteFunc(a.Logins, func(l *Login) bool { return l.Account == p.ID })
			}
			err = a.save()
		}
		a.mu.Unlock()
		if err != nil {
			fail(w, err)
			return
		}
		if cut {
			a.onOff(p.ID)
		}
		reply(w, 200, personOut{p.ID, p.Name, p.Admin, p.Off})
	}))
	m.HandleFunc("PUT /api/guests", admin(func(w http.ResponseWriter, r *http.Request, u *User) {
		var q struct{ On bool }
		if !body(w, r, 1<<12, &q) {
			return
		}
		a.mu.Lock()
		defer a.mu.Unlock()
		a.Guests = q.On
		if err := a.save(); err != nil {
			fail(w, err)
			return
		}
		reply(w, 200, msg{"on": q.On})
	}))
	// Who may use a project. The name is in the query, because it can hold any character.
	m.HandleFunc("GET /api/projects/people", in(func(w http.ResponseWriter, r *http.Request, u *User) {
		name := r.URL.Query().Get("project")
		if !u.owns(name) || name == "" {
			reply(w, 403, msg{"error": "only the owner of a project can share it"})
			return
		}
		a.mu.Lock()
		defer a.mu.Unlock()
		out := map[string]string{}
		if p := a.project(name); p != nil {
			out = p.People
		}
		reply(w, 200, out)
	}))
	m.HandleFunc("PUT /api/projects/people", in(func(w http.ResponseWriter, r *http.Request, u *User) {
		var q struct{ Project, Person, Right string }
		if !body(w, r, 1<<12, &q) {
			return
		}
		q.Project = clean(q.Project, 80)
		if !u.owns(q.Project) || q.Project == "" {
			reply(w, 403, msg{"error": "only the owner of a project can share it"})
			return
		}
		a.mu.Lock()
		defer a.mu.Unlock()
		p := a.project(q.Project)
		if p == nil {
			p = &Project{Name: q.Project, Owner: u.ID, People: map[string]string{}}
			a.Projects = append(a.Projects, p)
		}
		n := map[string]string{}
		for k, v := range p.People {
			n[k] = v
		}
		switch {
		case a.byID(q.Person) == nil || q.Person == u.ID || !slices.Contains([]string{"", canView, canEdit}, q.Right):
			fail(w, bad("this cannot be shared like that"))
			return
		case q.Right == "":
			delete(n, q.Person)
		default:
			n[q.Person] = q.Right
		}
		p.People = n
		if err := a.save(); err != nil {
			fail(w, err)
			return
		}
		reply(w, 200, n)
	}))
}

// rights tells the page what somebody may do in every project they can see.
func (u *User) rights() map[string]string {
	out := map[string]string{}
	if u == nil {
		return out
	}
	u.acc.mu.Lock()
	defer u.acc.mu.Unlock()
	for _, p := range u.acc.Projects {
		if p.Owner == u.ID {
			out[p.Name] = "own"
		} else if r := p.People[u.ID]; r != "" {
			out[p.Name] = r
		}
	}
	return out
}

// renamed keeps the rights when a project gets another name.
func (a *Accounts) renamed(from, to string) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if p := a.project(from); p != nil {
		p.Name = to
	}
	return a.save()
}

// resetPassword is what `fragor password` does, on the computer the server runs on.
func resetPassword(dir, name string) (string, error) {
	a := &Accounts{file: filepath.Join(dir, "accounts.json")}
	if err := a.load(); err != nil {
		return "", err
	}
	p := a.byName(name)
	if p == nil {
		return "", errors.New("there is no account with this name")
	}
	c := newCode() + newCode()
	pass := c[:4] + "-" + c[4:8] + "-" + c[8:12] + "-" + c[12:]
	if err := p.setPassword(pass); err != nil {
		return "", err
	}
	p.Off = false
	a.Logins = slices.DeleteFunc(a.Logins, func(l *Login) bool { return l.Account == p.ID })
	return pass, a.save()
}
