package main

import (
	"net/http"
	"strings"
)

// The to-do list, for the people who use Fragor. What agents may do with it is in main.go: read it and add to it.

func (u *User) requestRight(r Request) string {
	if u == nil {
		return canEdit
	}
	u.acc.mu.Lock()
	defer u.acc.mu.Unlock()
	return u.right(r.Project, r.Owner)
}

func (u *User) seesRequest(r Request) bool { return u.requestRight(r) != "" }

func (x *site) todoRoutes(m *http.ServeMux, in func(func(http.ResponseWriter, *http.Request, *User)) http.HandlerFunc) {
	s := x.store
	// change passes on entries that this person may change. What they may not see does not exist for them.
	change := func(f func(http.ResponseWriter, *http.Request, *User, Request)) http.HandlerFunc {
		return in(func(w http.ResponseWriter, r *http.Request, u *User) {
			q, err := s.request(r.PathValue("id"))
			if err != nil || !u.seesRequest(q) {
				fail(w, errNotFound)
				return
			}
			if u.requestRight(q) != canEdit {
				reply(w, 403, msg{"error": "you may look at this, not change it"})
				return
			}
			f(w, r, u, q)
		})
	}
	m.HandleFunc("POST /api/requests", in(func(w http.ResponseWriter, r *http.Request, u *User) {
		var q Request
		if !body(w, r, 1<<16, &q) {
			return
		}
		q.From, q.Owner = "", ""
		if u != nil {
			q.From, q.Owner = u.Name, u.ID
		}
		if err := u.into(clean(q.Project, 80)); err != nil {
			fail(w, err)
			return
		}
		q, err := s.note(q)
		if err != nil {
			fail(w, err)
			return
		}
		reply(w, 201, q)
	}))
	m.HandleFunc("PUT /api/requests/{id}", change(func(w http.ResponseWriter, r *http.Request, u *User, q Request) {
		var c RequestChange
		if !body(w, r, 1<<16, &c) {
			return
		}
		if c.Project != nil && !strings.EqualFold(clean(*c.Project, 80), q.Project) {
			if err := u.into(clean(*c.Project, 80)); err != nil {
				fail(w, err)
				return
			}
		}
		if c.Item != nil && *c.Item != "" && u != nil {
			if it, _, err := s.get(*c.Item); err != nil || !u.sees(it) {
				fail(w, bad("there is no such sound"))
				return
			}
		}
		q, err := s.changeRequest(q.ID, c)
		if err != nil {
			fail(w, err)
			return
		}
		reply(w, 200, q)
	}))
	m.HandleFunc("DELETE /api/requests/{id}", change(func(w http.ResponseWriter, r *http.Request, u *User, q Request) {
		if err := s.dropRequest(q.ID); err != nil {
			fail(w, err)
			return
		}
		reply(w, 200, msg{"gone": q.ID})
	}))
}
