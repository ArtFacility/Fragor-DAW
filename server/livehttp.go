package main

import (
	"net/http"
	"net/url"
	"slices"

	"github.com/coder/websocket"
)

// sameSite tells whether a WebSocket was opened by Fragor's own page, or by a program. Browsers let any page try.
func sameSite(r *http.Request) bool {
	if s := r.Header.Get("Sec-Fetch-Site"); s != "" {
		return s == "same-origin"
	}
	o := r.Header.Get("Origin")
	if o == "" {
		return true
	}
	u, err := url.Parse(o)
	return err == nil && u.Host != "" && slices.Contains([]string{r.Host, r.Header.Get("X-Forwarded-Host")}, u.Host)
}

func accept(w http.ResponseWriter, r *http.Request) *websocket.Conn {
	if !sameSite(r) {
		http.Error(w, "not from here", http.StatusForbidden)
		return nil
	}
	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true}) // sameSite has looked at the origin
	if err != nil {
		return nil // Accept has answered
	}
	return ws
}

// summary describes a session to people who may use the library.
func (s *Session) summary() msg {
	s.mu.Lock()
	defer s.mu.Unlock()
	here, hostName := 0, ""
	for _, p := range s.folk {
		if p.conn != nil {
			here++
		}
		if p.Role == host {
			hostName = p.Name
		}
	}
	return msg{"id": s.ID, "token": s.Token, "item": s.item, "song": str(s.song["name"]), "project": str(s.song["project"]), "host": hostName, "here": here, "locked": s.opts.Locked}
}

func (h *Hub) sessions() []msg {
	h.mu.Lock()
	l := []*Session{}
	for _, s := range h.all {
		l = append(l, s)
	}
	h.mu.Unlock()
	out := []msg{}
	for _, s := range l {
		out = append(out, s.summary())
	}
	return out
}

func (h *Hub) routes(m *http.ServeMux, x *site) {
	// who gives the account that asks. ok is false when one is needed and there is none.
	who := func(r *http.Request) (u *User, ok bool) {
		if x.acc == nil {
			return nil, true
		}
		u = x.acc.user(r)
		return u, u != nil
	}
	m.HandleFunc("GET /api/live", func(w http.ResponseWriter, r *http.Request) {
		u, ok := who(r)
		if !ok {
			reply(w, 401, msg{"error": "sign in first"})
			return
		}
		reply(w, 200, slices.DeleteFunc(h.sessions(), func(l msg) bool {
			it, _, err := h.store.get(l["item"].(string))
			return err != nil || !u.sees(it)
		}))
	})
	m.HandleFunc("POST /api/live", func(w http.ResponseWriter, r *http.Request) {
		u, ok := who(r)
		if !ok {
			reply(w, 401, msg{"error": "sign in first"})
			return
		}
		var a struct {
			Item, Name string
			Opts       Options
		}
		if !body(w, r, 1<<16, &a) {
			return
		}
		id := ""
		if u != nil {
			id, a.Name = u.ID, u.Name
			if it, _, err := h.store.get(a.Item); err != nil || !u.edits(it) {
				reply(w, 403, msg{"error": "you may look at this song, not change it"})
				return
			}
		}
		s, key, err := h.start(a.Item, a.Name, id, u.sees, a.Opts)
		if err != nil {
			fail(w, err)
			return
		}
		reply(w, 201, msg{"id": s.ID, "token": s.Token, "key": key})
	})
	m.HandleFunc("GET /api/live/ws", func(w http.ResponseWriter, r *http.Request) {
		u, ok := who(r)
		v := visitor{sees: u.sees}
		if u != nil {
			v.account, v.name = u.ID, u.Name
		}
		if !ok {
			x.acc.mu.Lock()
			guests := x.acc.Guests
			x.acc.mu.Unlock()
			if from := addressOf(r, x.acc.proxy); !guests || !x.acc.tries.ok("join "+from, false) {
				http.Error(w, "sign in first", http.StatusUnauthorized)
				return
			}
			v = visitor{missed: func() { x.acc.tries.ok("join "+addressOf(r, x.acc.proxy), true) }}
		}
		if ws := accept(w, r); ws != nil {
			h.talk(r.Context(), ws, v)
		}
	})
}

// outside serves people from beyond the library: one WebSocket into a session, and nothing else.
func outside(h *Hub, only *Session) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if ws := accept(w, r); ws != nil {
			h.talk(r.Context(), ws, visitor{only: only})
		}
	})
}
