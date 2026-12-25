package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/json"
	"log"
	"net"
	"net/http"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
)

// The relay lets people meet who can't reach each other directly. A host's Fragor keeps one connection to it and gets
// a join code. For each guest with that code the host opens another, and the relay joins the two. It stores nothing
// and never looks into what passes.

const relayDone websocket.StatusCode = 4000 // the host closes the session for good

const codeLetters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // 32, without the ones that look alike

type relayOptions struct {
	max      int    // sessions at once
	perHost  int    // sessions at once from one address
	password string // needed to open a session; joining needs only the code
	proxy    bool   // behind a reverse proxy: the address of a person is in X-Forwarded-For
}

type relayRoom struct {
	code, key, from string
	conn            *websocket.Conn // of the host, nil while it is down
	mu              sync.Mutex      // one message to the host at a time
	guests          int
	bytes           atomic.Int64
	gone            *time.Timer
	stop            chan struct{}
}

type relayGuest struct {
	ws   chan *websocket.Conn
	done chan struct{}
	room *relayRoom
}

type relay struct {
	opts    relayOptions
	hold    time.Duration // how long a code is kept for a host whose connection dropped
	mu      sync.Mutex
	rooms   map[string]*relayRoom
	waiting map[string]*relayGuest
	tries   *throttle
	total   atomic.Int64
}

func newRelay(o relayOptions) *relay {
	return &relay{opts: o, hold: 2 * time.Minute, rooms: map[string]*relayRoom{}, waiting: map[string]*relayGuest{}, tries: newThrottle(20, time.Minute)}
}

// throttle allows an address so many tries at once, and that many again per span of time.
type throttle struct {
	mu   sync.Mutex
	most float64
	per  time.Duration
	left map[string]*tries
}
type tries struct {
	n float64
	t time.Time
}

func newThrottle(most int, per time.Duration) *throttle {
	return &throttle{most: float64(most), per: per, left: map[string]*tries{}}
}

// ok tells whether another try is allowed; take uses one up.
func (l *throttle) ok(who string, take bool) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	if len(l.left) > 10000 {
		for k, v := range l.left {
			if now.Sub(v.t) > l.per {
				delete(l.left, k)
			}
		}
	}
	v := l.left[who]
	if v == nil {
		v = &tries{l.most, now}
		l.left[who] = v
	}
	v.n = min(l.most, v.n+now.Sub(v.t).Seconds()/l.per.Seconds()*l.most)
	v.t = now
	if v.n < 1 {
		return false
	}
	if take {
		v.n--
	}
	return true
}

// addressOf is where a request comes from. IPv6 users have a whole /64 each, so only that much counts.
func addressOf(r *http.Request, proxy bool) string {
	a, _, _ := net.SplitHostPort(r.RemoteAddr)
	if f := r.Header.Get("X-Forwarded-For"); proxy && f != "" {
		l := strings.Split(f, ",")
		a = strings.TrimSpace(l[len(l)-1]) // the last one was written by our own proxy
	}
	if ip := net.ParseIP(a); ip != nil && ip.To4() == nil {
		return ip.Mask(net.CIDRMask(64, 128)).String()
	}
	return a
}

func newCode() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	for i := range b {
		b[i] = codeLetters[b[i]%32]
	}
	return string(b)
}

// tidyCode reads a code as people type it: any case, with or without the dash. Empty if it is none.
func tidyCode(s string) string {
	s = strings.Map(func(r rune) rune {
		if r == '-' || r == ' ' {
			return -1
		}
		return r
	}, strings.ToUpper(s))
	if len(s) != 8 || strings.Trim(s, codeLetters) != "" {
		return ""
	}
	return s
}

func (r *relay) routes(m *http.ServeMux) {
	m.HandleFunc("GET /relay/host", r.host)
	m.HandleFunc("GET /relay/take", r.take)
	m.HandleFunc("GET /api/live/ws", r.guest)
	m.HandleFunc("GET /relay/stats", func(w http.ResponseWriter, q *http.Request) {
		if ip := net.ParseIP(addressOf(q, false)); ip == nil || !ip.IsLoopback() || q.Header.Get("X-Forwarded-For") != "" {
			http.NotFound(w, q) // for the owner, on the machine itself
			return
		}
		var ms runtime.MemStats
		runtime.ReadMemStats(&ms)
		r.mu.Lock()
		defer r.mu.Unlock()
		n := 0
		for _, x := range r.rooms {
			n += x.guests
		}
		reply(w, 200, msg{"sessions": len(r.rooms), "guests": n, "bytes": r.total.Load(), "memory": ms.Sys - ms.HeapReleased, "goroutines": runtime.NumGoroutine()})
	})
}

type relayHello struct {
	Password string `json:"password"`
	Code     string `json:"code"`
	Key      string `json:"key"`
}

func (r *relay) host(w http.ResponseWriter, q *http.Request) {
	ws, from := accept(w, q), addressOf(q, r.opts.proxy)
	if ws == nil {
		return
	}
	defer ws.CloseNow()
	ws.SetReadLimit(4096)
	out := func(why string) {
		c, cancel := context.WithTimeout(q.Context(), 5*time.Second)
		defer cancel()
		_ = ws.Write(c, websocket.MessageText, mustJSON(msg{"out": why}))
		_ = ws.Close(websocket.StatusNormalClosure, "")
	}
	first, cancel := context.WithTimeout(q.Context(), 15*time.Second)
	_, b, err := ws.Read(first)
	cancel()
	var h relayHello
	if err != nil || json.Unmarshal(b, &h) != nil {
		return
	}
	if r.opts.password != "" {
		if !r.tries.ok("host "+from, false) {
			out("Too many wrong passwords. Wait a minute.")
			return
		}
		if subtle.ConstantTimeCompare([]byte(h.Password), []byte(r.opts.password)) != 1 {
			r.tries.ok("host "+from, true)
			out("This relay asks for a password to host, and this is not it.")
			return
		}
	}
	r.mu.Lock()
	x := r.rooms[tidyCode(h.Code)]
	if x != nil && subtle.ConstantTimeCompare([]byte(x.key), []byte(h.Key)) == 1 {
		if x.gone != nil {
			x.gone.Stop()
			x.gone = nil
		}
		if x.conn != nil {
			x.conn.CloseNow()
		}
	} else {
		n := 0
		for _, o := range r.rooms {
			if o.from == from {
				n++
			}
		}
		if len(r.rooms) >= r.opts.max || n >= r.opts.perHost {
			r.mu.Unlock()
			out("This relay is full at the moment.")
			return
		}
		x = &relayRoom{code: tidyCode(h.Code), key: h.Key, from: from, stop: make(chan struct{})}
		if x.code == "" || len(x.key) != 32 { // else the relay was restarted, and the host asks for its old code
			x.code, x.key = newCode(), secret()
		}
		for r.rooms[x.code] != nil {
			x.code = newCode()
		}
		r.rooms[x.code] = x
	}
	x.conn = ws
	r.mu.Unlock()
	var done atomic.Bool
	if x.tell(ws, msg{"code": x.code[:4] + "-" + x.code[4:], "key": x.key}) == nil {
		ctx, over := context.WithCancel(q.Context())
		go func() {
			_, _, err := ws.Read(ctx) // the host has nothing more to say, except goodbye
			done.Store(websocket.CloseStatus(err) == relayDone)
			over()
		}()
		for alive := true; alive; {
			select {
			case <-ctx.Done():
				alive = false
			case <-time.After(20 * time.Second):
				p, cancel := context.WithTimeout(ctx, 15*time.Second)
				alive = ws.Ping(p) == nil
				cancel()
			}
		}
	}
	ws.CloseNow()
	r.mu.Lock()
	defer r.mu.Unlock()
	if x.conn != ws {
		return // back already
	}
	x.conn = nil
	if done.Load() { // the host has shut this way in
		if r.rooms[x.code] == x {
			delete(r.rooms, x.code)
			close(x.stop)
		}
		return
	}
	x.gone = time.AfterFunc(r.hold, func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		if x.conn == nil && r.rooms[x.code] == x {
			delete(r.rooms, x.code)
			close(x.stop)
		}
	})
}

func (x *relayRoom) tell(ws *websocket.Conn, m msg) error {
	x.mu.Lock()
	defer x.mu.Unlock()
	c, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return ws.Write(c, websocket.MessageText, mustJSON(m))
}

const relayGuests = maxPeople + 4 // connections per session: those who come back overlap with their old one for a moment

// guest waits with somebody at the door until the host has opened a connection for them.
func (r *relay) guest(w http.ResponseWriter, q *http.Request) {
	from := addressOf(q, r.opts.proxy)
	if !r.tries.ok(from, false) {
		http.Error(w, "too many tries", http.StatusTooManyRequests)
		return
	}
	ws := accept(w, q)
	if ws == nil {
		return
	}
	defer ws.CloseNow()
	r.mu.Lock()
	x := r.rooms[tidyCode(q.URL.Query().Get("code"))]
	why := ""
	var host *websocket.Conn
	switch {
	case x == nil:
		r.tries.ok(from, true)
		why = "There is no session with this code. It ends when the host leaves."
	case x.conn == nil:
		why = "" // the host is reconnecting: closing without a word makes the guest try again
	case x.guests >= relayGuests:
		why = "This session is full: eight people are in it."
	default:
		host = x.conn
		x.guests++
	}
	id, g := secret(), &relayGuest{ws: make(chan *websocket.Conn), done: make(chan struct{}), room: x}
	if host != nil {
		r.waiting[id] = g
	}
	r.mu.Unlock()
	if host == nil {
		if why != "" {
			c, cancel := context.WithTimeout(q.Context(), 5*time.Second)
			_ = ws.Write(c, websocket.MessageText, mustJSON(msg{"out": why}))
			cancel()
			_ = ws.Close(websocket.StatusNormalClosure, "")
			return
		}
		_ = ws.Close(websocket.StatusTryAgainLater, "")
		return
	}
	defer func() {
		close(g.done)
		r.mu.Lock()
		x.guests--
		delete(r.waiting, id)
		r.mu.Unlock()
	}()
	if x.tell(host, msg{"guest": id}) != nil {
		host.CloseNow()
		return
	}
	select {
	case other := <-g.ws:
		ctx, cancel := context.WithCancel(q.Context())
		defer cancel()
		go func() {
			select {
			case <-x.stop:
				cancel()
			case <-ctx.Done():
			}
		}()
		pipe(ctx, ws, other, &r.total)
	case <-time.After(15 * time.Second):
	case <-q.Context().Done():
	}
}

// take is the host's connection for one guest. The id came over the host's own connection and works once.
func (r *relay) take(w http.ResponseWriter, q *http.Request) {
	id := q.URL.Query().Get("id")
	r.mu.Lock()
	g := r.waiting[id]
	delete(r.waiting, id)
	r.mu.Unlock()
	if g == nil {
		http.NotFound(w, q)
		return
	}
	ws := accept(w, q)
	if ws == nil {
		return
	}
	select {
	case g.ws <- ws:
		<-g.done // the pipe belongs to the guest's side
	case <-g.done:
		ws.CloseNow()
	}
}

// watch writes a line now and then, so the owner sees how busy it is.
func (r *relay) watch(ctx context.Context) {
	was := int64(0)
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(10 * time.Minute):
		}
		r.mu.Lock()
		n, g := len(r.rooms), 0
		for _, x := range r.rooms {
			g += x.guests
		}
		r.mu.Unlock()
		if b := r.total.Load(); n > 0 || b != was {
			log.Printf("relay: %d sessions, %d guests, %.1f MB passed in ten minutes", n, g, float64(b-was)/1e6)
			was = b
		}
	}
}
