package main

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log"
	"math/big"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/coder/websocket"
)

// Doors are the ways into a session for people whose Fragor runs elsewhere: a join code on a relay, or straight to
// this computer, encrypted with a certificate made for this one session. The invite carries its fingerprint.

const directPort = 8107

var directHost = "" // listen on this address only, instead of all

// Door is what the host sees of the way in.
type Door struct {
	Way    string `json:"way"`    // relay, direct
	Invite string `json:"invite"` // what to send to friends
	Code   string `json:"code,omitempty"`
	Up     bool   `json:"up"` // false while the relay can't be reached
	Why    string `json:"why,omitempty"`
}

// Invite is an invitation, taken apart.
type Invite struct {
	URL   string   // ws(s)://…/api/live/ws?code=… : a relay, or somebody's server
	Addrs []string // or the addresses of the host's computer
	Print []byte
	Token string
}

const directMark = "fragor1."

type directInvite struct {
	A []string `json:"a"`
	F []byte   `json:"f"`
	T string   `json:"t"`
}

var errStranger = errors.New("this is not the computer the invite came from")
var errInvite = errors.New("this is not an invite Fragor knows")

// parseInvite reads whatever people paste: a link, a code, a code with the relay's name, or a direct invite.
func parseInvite(s, relay string) (Invite, error) {
	s = strings.TrimSpace(s)
	if b, ok := strings.CutPrefix(s, directMark); ok {
		raw, err := base64.RawURLEncoding.DecodeString(b)
		var d directInvite
		if err != nil || json.Unmarshal(raw, &d) != nil || len(d.F) != 32 || d.T == "" || len(d.A) == 0 || len(d.A) > 16 {
			return Invite{}, errInvite
		}
		return Invite{Addrs: d.A, Print: d.F, Token: d.T}, nil
	}
	if u, err := url.Parse(s); err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Host != "" {
		f, err := url.ParseQuery(u.Fragment)
		t := f.Get("join")
		if err != nil || t == "" {
			return Invite{}, errInvite
		}
		if c := tidyCode(t); c != "" {
			t = c
		}
		return Invite{URL: liveURL(u, t), Token: t}, nil
	}
	code, at, _ := strings.Cut(s, "@")
	c := tidyCode(code)
	if c == "" {
		return Invite{}, errInvite
	}
	if at == "" {
		at = relay
	}
	if at == "" {
		return Invite{}, errors.New("this code needs the name of its relay: CODE@relay, or set your relay first")
	}
	u, err := relayURL(at)
	if err != nil {
		return Invite{}, err
	}
	return Invite{URL: liveURL(u, c), Token: c}, nil
}

func liveURL(u *url.URL, code string) string {
	v := *u
	v.Scheme = strings.Replace(u.Scheme, "http", "ws", 1)
	v.Path = strings.TrimSuffix(u.Path, "/") + "/api/live/ws"
	v.RawQuery, v.Fragment = url.Values{"code": {code}}.Encode(), ""
	return v.String()
}

// relayURL reads a relay's address: a bare name means https. Without encryption only on this computer or if asked for.
func relayURL(s string) (*url.URL, error) {
	s = strings.TrimSpace(s)
	if !strings.Contains(s, "://") {
		h, _, _ := strings.Cut(s, ":")
		if h == "localhost" || strings.HasPrefix(h, "127.") {
			s = "http://" + s
		} else {
			s = "https://" + s
		}
	}
	u, err := url.Parse(s)
	if err != nil || u.Host == "" || u.Scheme != "https" && u.Scheme != "http" {
		return nil, errors.New("this is not the address of a relay")
	}
	u.RawQuery, u.Fragment, u.User, u.Path = "", "", nil, strings.TrimSuffix(u.Path, "/")
	return u, nil
}

// dial reaches the host of an invite.
func (v Invite) dial(ctx context.Context) (*websocket.Conn, error) {
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	if v.URL != "" {
		ws, _, err := websocket.Dial(ctx, v.URL, nil)
		return ws, err
	}
	cl := &http.Client{Transport: &http.Transport{TLSClientConfig: pinned(v.Print)}}
	type res struct {
		ws  *websocket.Conn
		err error
	}
	c := make(chan res, len(v.Addrs))
	for _, a := range v.Addrs { // all at once: which of them can be reached depends on where the guest is
		go func() {
			ws, _, err := websocket.Dial(ctx, "wss://"+a+"/", &websocket.DialOptions{HTTPClient: cl})
			c <- res{ws, err}
		}()
	}
	var last error
	for i := range v.Addrs {
		r := <-c
		if r.err != nil {
			if last == nil || errors.Is(r.err, errStranger) {
				last = r.err // that somebody else answered matters more than that nobody did
			}
			continue
		}
		go func(left int) { // the slower ones are not needed
			for range left {
				if r := <-c; r.ws != nil {
					r.ws.CloseNow()
				}
			}
		}(len(v.Addrs) - i - 1)
		return r.ws, nil
	}
	return nil, last
}

// pinned accepts exactly the certificate whose fingerprint came with the invite, whoever signed it.
func pinned(print []byte) *tls.Config {
	return &tls.Config{MinVersion: tls.VersionTLS13, InsecureSkipVerify: true, VerifyConnection: func(s tls.ConnectionState) error {
		if len(s.PeerCertificates) == 0 {
			return errors.New("no certificate")
		}
		if sum := sha256.Sum256(s.PeerCertificates[0].Raw); !slices.Equal(sum[:], print) {
			return errStranger
		}
		return nil
	}}
}

func throwAwayCert() (tls.Certificate, []byte, error) {
	k, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return tls.Certificate{}, nil, err
	}
	n, _ := rand.Int(rand.Reader, big.NewInt(1<<62))
	t := &x509.Certificate{SerialNumber: n, Subject: pkix.Name{CommonName: "fragor"}, NotBefore: time.Now().Add(-24 * time.Hour), NotAfter: time.Now().Add(30 * 24 * time.Hour), KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
	der, err := x509.CreateCertificate(rand.Reader, t, t, &k.PublicKey, k)
	if err != nil {
		return tls.Certificate{}, nil, err
	}
	sum := sha256.Sum256(der)
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: k}, sum[:], nil
}

// myAddresses lists where this computer may be reached: at home, or in a private network such as Tailscale's.
func myAddresses() []string {
	out := []string{}
	l, _ := net.InterfaceAddrs()
	for _, a := range l {
		if n, ok := a.(*net.IPNet); ok && !n.IP.IsLoopback() && !n.IP.IsLinkLocalUnicast() && n.IP.IsGlobalUnicast() {
			out = append(out, n.IP.String())
		}
	}
	slices.SortStableFunc(out, func(a, b string) int { return strings.Count(a, ":") - strings.Count(b, ":") })
	return out[:min(len(out), 8)]
}

// setDoor remembers the way in and shows it to the host.
func (s *Session) setDoor(d *Door) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.door = d
	if h := s.person(func(p *Person) bool { return p.Role == host }); h != nil {
		s.send(h, msg{"door": d})
	}
}

// addToken makes another invite valid, and close forgets it when that way in is shut.
func (s *Session) addToken(t string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.also = append(s.also, t)
}

// swapDoor shuts the present way in, if any, and keeps what will shut the next one. False if the session is over.
func (s *Session) swapDoor(shut func()) bool {
	s.mu.Lock()
	if s.ended {
		s.mu.Unlock()
		return false
	}
	old := s.shut
	s.shut = shut
	s.also = nil
	s.mu.Unlock()
	if old != nil {
		old()
	}
	return true
}

// openDirect listens on this computer for guests. address is what friends use from outside, if the host knows it.
func (h *Hub) openDirect(s *Session, address string, port int) error {
	if port == 0 {
		port = directPort
	}
	s.swapDoor(nil) // the same port may be wanted again
	cert, print, err := throwAwayCert()
	if err != nil {
		return err
	}
	ln, err := net.Listen("tcp", net.JoinHostPort(directHost, strconv.Itoa(port)))
	if err != nil {
		return bad("port %d is in use on this computer. Choose another", port)
	}
	port = ln.Addr().(*net.TCPAddr).Port
	addrs := []string{}
	add := func(a string) {
		if _, _, err := net.SplitHostPort(a); err != nil {
			a = net.JoinHostPort(strings.Trim(a, "[]"), strconv.Itoa(port))
		}
		if !slices.Contains(addrs, a) {
			addrs = append(addrs, a)
		}
	}
	if a := clean(address, 200); a != "" {
		add(a)
	}
	for _, a := range myAddresses() {
		add(a)
	}
	if len(addrs) == 0 {
		add("127.0.0.1")
	}
	t := newThrottle(30, time.Minute)
	m := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if a := addressOf(r, false); !t.ok(a, true) {
			http.Error(w, "too many tries", http.StatusTooManyRequests)
			return
		}
		outside(h, s).ServeHTTP(w, r)
	})
	srv := &http.Server{Handler: m, ReadHeaderTimeout: 10 * time.Second, MaxHeaderBytes: 8 << 10, ErrorLog: log.New(io.Discard, "", 0), TLSConfig: &tls.Config{MinVersion: tls.VersionTLS13, Certificates: []tls.Certificate{cert}, NextProtos: []string{"http/1.1"}}}
	if !s.swapDoor(func() { _ = srv.Close() }) {
		ln.Close()
		return errNotFound
	}
	go func() { _ = srv.ServeTLS(ln, "", "") }()
	b, _ := json.Marshal(directInvite{addrs, print, s.Token})
	s.setDoor(&Door{Way: "direct", Invite: directMark + base64.RawURLEncoding.EncodeToString(b), Up: true})
	return nil
}

// openRelay gets a join code from a relay and keeps it for as long as the session lasts.
func (h *Hub) openRelay(s *Session, address, password string) error {
	u, err := relayURL(address)
	if err != nil {
		return bad("%s", err)
	}
	ctx, stop := context.WithCancel(context.Background())
	first := make(chan error, 1)
	base := *u
	base.Scheme = strings.Replace(u.Scheme, "http", "ws", 1)
	if !s.swapDoor(stop) {
		stop()
		return errNotFound
	}
	go func() {
		defer stop()
		var code, key string
		for wait := time.Second / 2; ; {
			c, err := h.keepRelay(ctx, s, u, &base, password, &code, &key, func() { wait = time.Second / 2; tryPut(first, nil) })
			if ctx.Err() != nil {
				return
			}
			if c || code == "" { // refused, or never there
				tryPut(first, err)
				s.setDoor(&Door{Way: "relay", Why: err.Error()})
				return
			}
			s.setDoor(&Door{Way: "relay", Code: code, Invite: relayLink(u, code), Why: "The relay can't be reached. Trying again."})
			select {
			case <-ctx.Done():
				return
			case <-time.After(wait):
			}
			wait = min(wait*2, 10*time.Second)
		}
	}()
	select {
	case err := <-first:
		if err != nil {
			return bad("%s", err)
		}
		return nil
	case <-time.After(15 * time.Second):
		stop()
		return bad("the relay does not answer")
	}
}

func tryPut(c chan error, err error) {
	select {
	case c <- err:
	default:
	}
}

func relayLink(u *url.URL, code string) string { return u.String() + "/#join=" + code }

// keepRelay holds one connection to the relay until it ends. final: there is no use in trying again.
func (h *Hub) keepRelay(ctx context.Context, s *Session, u, base *url.URL, password string, code, key *string, up func()) (final bool, err error) {
	dc, cancel := context.WithTimeout(ctx, 12*time.Second)
	ws, _, err := websocket.Dial(dc, base.String()+"/relay/host", nil)
	cancel()
	if err != nil {
		return false, errors.New("the relay does not answer")
	}
	defer ws.CloseNow()
	if err = ws.Write(ctx, websocket.MessageText, mustJSON(relayHello{password, *code, *key})); err != nil {
		return false, errors.New("the relay does not answer")
	}
	over := make(chan struct{})
	defer close(over)
	go func() {
		t := time.NewTicker(20 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-over:
				return
			case <-ctx.Done():
				_ = ws.Close(relayDone, "")
				return
			case <-t.C:
				p, cancel := context.WithTimeout(ctx, 15*time.Second)
				err := ws.Ping(p)
				cancel()
				if err != nil {
					ws.CloseNow()
					return
				}
			}
		}
	}()
	for {
		_, b, err := ws.Read(context.Background()) // ends when the connection is closed, above
		if err != nil {
			return false, errors.New("the relay does not answer")
		}
		var m struct{ Code, Key, Guest, Out string }
		if json.Unmarshal(b, &m) != nil {
			continue
		}
		switch {
		case m.Out != "":
			return true, errors.New(m.Out)
		case m.Code != "":
			*code, *key = m.Code, m.Key
			s.mu.Lock()
			s.also = []string{tidyCode(m.Code)}
			s.mu.Unlock()
			s.setDoor(&Door{Way: "relay", Code: m.Code, Invite: relayLink(u, m.Code), Up: true})
			up()
		case m.Guest != "":
			go func() {
				dc, cancel := context.WithTimeout(ctx, 12*time.Second)
				g, _, err := websocket.Dial(dc, base.String()+"/relay/take?id="+url.QueryEscape(m.Guest), nil)
				cancel()
				if err == nil {
					h.talk(ctx, g, visitor{only: s})
				}
			}()
		}
	}
}

// via connects the page of a guest to the host an invite leads to.
func via(w http.ResponseWriter, r *http.Request, relay string) {
	v, err := parseInvite(r.URL.Query().Get("invite"), relay)
	ws := accept(w, r)
	if ws == nil {
		return
	}
	defer ws.CloseNow()
	var far *websocket.Conn
	if err == nil {
		if far, err = v.dial(r.Context()); err != nil {
			log.Print("joining: ", err)
			_ = ws.Close(websocket.StatusTryAgainLater, "")
			return
		}
	} else {
		c, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		_ = ws.Write(c, websocket.MessageText, mustJSON(msg{"out": strings.ToUpper(err.Error()[:1]) + err.Error()[1:] + "."}))
		_ = ws.Close(websocket.StatusNormalClosure, "")
		return
	}
	pipe(r.Context(), ws, far, nil)
}

func (h *Hub) doorRoutes(m *http.ServeMux, settings *Settings) {
	m.HandleFunc("POST /api/live/{id}/door", func(w http.ResponseWriter, r *http.Request) {
		var a struct {
			Way, Address, Password string
			Port                   int
		}
		if !body(w, r, 1<<16, &a) {
			return
		}
		h.mu.Lock()
		s := h.all[r.PathValue("id")]
		h.mu.Unlock()
		if s == nil {
			fail(w, errNotFound)
			return
		}
		err := bad("no such way in")
		switch a.Way {
		case "direct":
			if a.Port < 0 || a.Port > 65535 {
				err = bad("a port is a number from 1 to 65535")
				break
			}
			err = h.openDirect(s, a.Address, a.Port)
		case "relay":
			if u, e := relayURL(a.Address); e == nil && a.Password == "" && u.String() == settings.get().Relay {
				a.Password = settings.get().Password
			}
			err = h.openRelay(s, a.Address, a.Password)
		case "none":
			s.swapDoor(nil)
			s.setDoor(nil)
			err = nil
		}
		if err != nil {
			fail(w, err)
			return
		}
		if a.Way != "none" { // next time these are filled in already
			_ = settings.set(func(v *settingsV) {
				v.Way = a.Way
				if a.Way == "direct" {
					v.Address, v.Port = clean(a.Address, 200), a.Port
				} else if u, err := relayURL(a.Address); err == nil {
					v.Relay, v.Password = u.String(), a.Password
				}
			})
		}
		s.mu.Lock()
		d := s.door
		s.mu.Unlock()
		reply(w, 200, msg{"door": d})
	})
	m.HandleFunc("GET /api/live/via", func(w http.ResponseWriter, r *http.Request) { via(w, r, settings.get().Relay) })
}
