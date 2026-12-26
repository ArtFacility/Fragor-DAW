package main

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

// A live session: one song that up to eight people edit together (docs/MULTIPLAYER.md). It lives in the server of
// the host. Everything goes over one WebSocket per person: JSON messages, and sound files in binary parts.

const (
	maxPeople   = 8
	maxMessage  = 2 << 20
	maxSound    = 40 << 20
	maxAdded    = 300 << 20
	maxAddedN   = 200
	partSize    = 64 << 10
	chatKept    = 200
	saveAfter   = 2 * time.Second
	atEvery     = 50 * time.Millisecond
	listenAhead = 300 // milliseconds between "play" and the first note, so it reaches everybody in time
)

var (
	graceLost   = 2 * time.Minute  // a host whose connection dropped
	graceClosed = 20 * time.Second // a host who closed the page, or is reloading it
	beat        = 5 * time.Second
	reactions   = []string{"👍", "👎", "❤️", "🔥", "😂", "😮", "🤔", "👀", "🎉", "🎵", "✨", "💤", "💀", "💩", "🗿"} // the same as in engine/reactions.ts
)

type msg = map[string]any

// Person is somebody in the session, also while their connection is down.
type Person struct {
	ID     int    `json:"id"`
	Name   string `json:"name"`
	Slot   int    `json:"slot"` // which of the eight colours and symbols
	Role   string `json:"role"`
	May    May    `json:"may"`
	Own    bool   `json:"own"`    // has switches of their own, so the session's do not change them
	Here   bool   `json:"here"`   // false while the connection is down
	Listen bool   `json:"listen"` // listens together with others
	key    string
	n      int // the last of their changes that was put in line
	visitor
	conn   *conn
	left   time.Time
	at     json.RawMessage
	budget float64 // messages they may still send
	filled time.Time
	putReq *upload
}

// Options are the host's choices.
type Options struct {
	Role   string `json:"role"` // what newcomers become
	May    May    `json:"may"`
	Copy   bool   `json:"copy"`   // guests may keep a copy
	Locked bool   `json:"locked"` // nobody new gets in
}

type transport struct {
	Playing bool            `json:"playing"`
	Pos     float64         `json:"pos"`
	At      int64           `json:"at"` // server time, in milliseconds
	Mode    json.RawMessage `json:"mode,omitempty"`
	By      int             `json:"by"`
}

type chatLine struct {
	By   int    `json:"by"`
	Name string `json:"name"`
	Text string `json:"text"`
	T    int64  `json:"t"`
}

type upload struct {
	r         float64
	c         Change
	file      string
	size, got int64
	f         *os.File
}

// Session is one live song.
type Session struct {
	ID     string
	Token  string     // whoever has it may join
	saving sync.Mutex // held while the song is written; taken before mu
	mu     sync.Mutex
	hub    *Hub
	store  *Store
	item   string
	song   obj
	seq    int
	opts   Options
	folk   []*Person
	next   int
	uses   map[string]bool // library sounds that people in the session may fetch
	added  int64
	addN   int
	chat   []chatLine
	play   transport
	dirty  bool
	since  time.Time // of the first change that is not saved
	saveT  *time.Timer
	moved  bool // presence to send out
	ended  bool
	kill   *time.Timer // ends the session when the host does not come back
	owner  string      // the account of the host, on a server with accounts
	also   []string    // other invites that are valid: the code on a relay
	door   *Door
	shut   func() // closes the door
	stop   context.CancelFunc
}

// Hub holds the sessions of this server.
type Hub struct {
	mu    sync.Mutex
	store *Store
	all   map[string]*Session
}

func newHub(s *Store) *Hub { return &Hub{store: s, all: map[string]*Session{}} }

// closeAll ends every session, saved, before the program stops.
func (h *Hub) closeAll(why string) {
	h.mu.Lock()
	l := []*Session{}
	for _, s := range h.all {
		l = append(l, s)
	}
	h.mu.Unlock()
	for _, s := range l {
		s.end(why)
	}
}

func (h *Hub) byToken(t string) *Session {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, s := range h.all {
		s.mu.Lock()
		found := t != "" && (s.Token == t || slices.Contains(s.also, t))
		s.mu.Unlock()
		if found {
			return s
		}
	}
	return nil
}

func (h *Hub) byKey(key string) *Session {
	h.mu.Lock()
	l := []*Session{}
	for _, s := range h.all {
		l = append(l, s)
	}
	h.mu.Unlock()
	for _, s := range l {
		s.mu.Lock()
		found := s.person(func(p *Person) bool { return p.key == key }) != nil
		s.mu.Unlock()
		if found && key != "" {
			return s
		}
	}
	return nil
}

func secret() string { return newID() + newID() }

func cleanName(s string) string {
	if s = strings.ReplaceAll(clean(s, 24), "\n", " "); s == "" {
		s = "Someone"
	}
	return s
}

func readSong(st *Store, id string) (Item, obj, error) {
	it, doc, err := st.get(id)
	if err != nil {
		return it, nil, err
	}
	if it.Kind != "song" || it.Deleted != nil {
		return it, nil, errNotFound
	}
	var song obj
	if err := json.Unmarshal(doc, &song); err != nil || len(list(song["channels"])) == 0 || len(list(song["patterns"])) == 0 || len(list(song["tracks"])) == 0 {
		return it, nil, bad("this song cannot be opened")
	}
	for _, k := range []string{"autos", "sections"} { // songs from the first days have none
		if song[k] == nil {
			song[k] = []any{}
		}
	}
	giveIDs(song)
	song["name"] = it.Name
	if it.Project != "" {
		song["project"] = it.Project
	}
	return it, song, nil
}

// start opens a session for a song. The host gets a key, and connects with it like everybody else.
func (h *Hub) start(item, name, account string, sees func(Item) bool, o Options) (*Session, string, error) {
	if o.Role != listener {
		o.Role = editor
	}
	_, song, err := readSong(h.store, item)
	if err != nil {
		return nil, "", err
	}
	if !h.store.lock(item, true) {
		return nil, "", bad("this song is already open in a session")
	}
	if _, err := h.store.keepNow(item); err != nil {
		h.store.lock(item, false)
		return nil, "", err
	}
	ctx, stop := context.WithCancel(context.Background())
	s := &Session{ID: newID(), Token: secret(), hub: h, store: h.store, item: item, song: song, opts: o, owner: account, uses: map[string]bool{}, stop: stop}
	s.allow(songRefs(song))
	p := &Person{ID: 1, Name: cleanName(name), Role: host, May: mayAll, key: secret(), visitor: visitor{sees: sees, account: account}, left: time.Now()}
	s.folk, s.next = []*Person{p}, 2
	s.kill = time.AfterFunc(graceLost, func() { s.end("The host is gone.") })
	h.mu.Lock()
	h.all[s.ID] = s
	h.mu.Unlock()
	go s.tick(ctx)
	return s, p.key, nil
}

func (s *Session) allow(ids []string) {
	for _, id := range ids {
		s.uses[id] = true
	}
}

func (s *Session) person(f func(*Person) bool) *Person {
	if i := slices.IndexFunc(s.folk, f); i >= 0 {
		return s.folk[i]
	}
	return nil
}

// items describes the sounds of the session: only what is needed to play them.
func (s *Session) items() []Item {
	out := []Item{}
	for id := range s.uses {
		if it, _, err := s.store.get(id); err == nil && it.Deleted == nil && it.Kind != "song" {
			out = append(out, trim(it))
		}
	}
	slices.SortFunc(out, func(a, b Item) int { return strings.Compare(a.Name+a.ID, b.Name+b.ID) })
	return out
}

func trim(it Item) Item {
	var d map[string]json.RawMessage
	_ = json.Unmarshal(it.Data, &d)
	keep := map[string]json.RawMessage{}
	for _, k := range []string{"bank", "prog", "seconds", "root", "loop", "color"} {
		if d[k] != nil {
			keep[k] = d[k]
		}
	}
	b, _ := json.Marshal(keep)
	return Item{ID: it.ID, Kind: it.Kind, Name: it.Name, Tags: []string{}, Rev: it.Rev, Created: it.Created, Updated: it.Updated, Files: it.Files, Data: b}
}

func (s *Session) send(p *Person, m any) {
	if p.conn == nil {
		return
	}
	b, err := json.Marshal(m)
	if err != nil {
		log.Print("live: ", err)
		return
	}
	p.conn.queue(b)
}

func (s *Session) all(m any) {
	b, err := json.Marshal(m)
	if err != nil {
		log.Print("live: ", err)
		return
	}
	for _, p := range s.folk {
		if p.conn != nil {
			p.conn.queue(b)
		}
	}
}

func (s *Session) tellPeople() { s.all(msg{"people": s.folk}) }

func now() int64 { return time.Now().UnixMilli() }

// join brings a connection into the session: a newcomer with the token, or somebody who was here before with their key.
func (s *Session) join(c *conn, h hello) (*Person, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ended {
		return nil, errors.New("this session has ended")
	}
	var p *Person
	if h.Key != "" {
		p = s.person(func(p *Person) bool { return p.key == h.Key && p.account == h.account })
	}
	if p == nil {
		if h.Token == "" || h.Token != s.Token && !slices.Contains(s.also, h.Token) {
			return nil, errors.New("this invite is no longer valid")
		}
		if s.opts.Locked {
			return nil, errors.New("the host lets nobody else in at the moment")
		}
		if len(s.folk) >= maxPeople { // somebody who dropped out a while ago makes room
			gone := s.person(func(p *Person) bool { return p.conn == nil && p.Role != host && time.Since(p.left) > 30*time.Second })
			if gone == nil {
				return nil, errors.New("this session is full: eight people are in it")
			}
			s.folk = slices.DeleteFunc(s.folk, func(p *Person) bool { return p == gone })
		}
		name := cleanName(h.Name)
		for i := 2; s.person(func(p *Person) bool { return strings.EqualFold(p.Name, name) }) != nil; i++ {
			name = cleanName(h.Name) + " " + string(rune('0'+i))
		}
		p = &Person{ID: s.next, Name: name, Role: s.opts.Role, May: s.opts.May, key: secret(), visitor: h.visitor}
		s.next++
		for s.person(func(x *Person) bool { return x.Slot == p.Slot }) != nil {
			p.Slot++
		}
		s.folk = append(s.folk, p)
	}
	if old := p.conn; old != nil {
		old.close("you joined again from another window")
	}
	p.conn, p.Here, p.budget, p.filled = c, true, 200, time.Now()
	if p.Role == host && s.kill != nil {
		s.kill.Stop()
		s.kill = nil
	}
	it, _, _ := s.store.get(s.item)
	s.send(p, msg{"welcome": msg{"v": protocol, "you": p.ID, "key": p.key, "n": p.n, "seq": s.seq, "song": s.song, "item": msg{"id": s.item, "rev": it.Rev}, "items": s.items(), "people": s.folk, "opts": s.opts, "chat": s.chat, "play": s.play, "time": now(), "member": p.sees != nil, "reactions": reactions}})
	if p.Role == host {
		s.send(p, msg{"door": s.door})
	}
	s.tellPeople()
	s.moved = true
	return p, nil
}

// gone notes that a connection ended.
func (s *Session) gone(p *Person, c *conn, closed bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if p.conn != c {
		return // they are already back
	}
	p.conn, p.Here, p.left, p.at = nil, false, time.Now(), nil
	p.dropUpload()
	if s.ended {
		return
	}
	if p.Role == host {
		wait := graceLost
		if closed {
			wait = graceClosed
		}
		s.kill = time.AfterFunc(wait, func() { s.end("The host has left.") })
		s.all(msg{"hostaway": now() + wait.Milliseconds()})
	}
	s.tellPeople()
	s.moved = true
}

// leave takes somebody out for good.
func (s *Session) leave(p *Person, why string) {
	s.folk = slices.DeleteFunc(s.folk, func(x *Person) bool { return x == p })
	if p.conn != nil {
		s.send(p, msg{"out": why})
		p.conn.finish()
		p.conn = nil
	}
	p.dropUpload()
	s.tellPeople()
}

// end closes the session for everybody and leaves the song saved.
func (s *Session) end(why string) {
	s.save()
	s.saving.Lock()
	defer s.saving.Unlock()
	s.mu.Lock()
	if s.ended {
		s.mu.Unlock()
		return
	}
	if c, ok := s.toSave(); ok { // changed in the last instant
		_, _ = s.store.saveLive(s.item, c)
	}
	s.ended = true
	if s.kill != nil {
		s.kill.Stop()
	}
	if s.saveT != nil {
		s.saveT.Stop()
	}
	s.store.lock(s.item, false)
	it, _, _ := s.store.get(s.item)
	s.all(msg{"end": msg{"why": why, "rev": it.Rev}})
	for _, p := range s.folk {
		if p.conn != nil {
			p.conn.finish()
		}
		p.dropUpload()
	}
	shut := s.shut
	s.mu.Unlock()
	s.stop()
	s.hub.mu.Lock()
	delete(s.hub.all, s.ID)
	s.hub.mu.Unlock()
	if shut != nil {
		time.AfterFunc(time.Second, shut) // the last words are still on their way
	}
}

// toSave gives the song as the library stores it, if anything changed. The caller holds the lock.
func (s *Session) toSave() (Change, bool) {
	if !s.dirty {
		return Change{}, false
	}
	doc, err := json.Marshal(s.song)
	if err != nil {
		log.Print("live: ", err)
		return Change{}, false
	}
	end := 0.0
	eachObj(s.song["tracks"], func(t obj) {
		eachObj(t["clips"], func(c obj) { end = max(end, num(c["t"])+num(c["l"])) })
	})
	data, _ := json.Marshal(msg{"bpm": num(s.song["bpm"]), "seconds": end * 15 / max(1, num(s.song["bpm"]))})
	name, project := str(s.song["name"]), str(s.song["project"])
	s.dirty = false
	return Change{Name: &name, Project: &project, Data: data, Doc: doc}, true
}

// save writes the song into the library, while people go on working.
func (s *Session) save() {
	s.saving.Lock()
	defer s.saving.Unlock()
	s.mu.Lock()
	c, ok := s.toSave()
	id, over := s.item, s.ended
	s.mu.Unlock()
	if !ok || over {
		return
	}
	it, err := s.store.saveLive(id, c)
	s.mu.Lock()
	defer s.mu.Unlock()
	if err != nil {
		log.Print("live: saving: ", err)
		s.dirty = true
		s.all(msg{"unsaved": true})
		if !s.ended {
			s.later(10 * time.Second)
		}
		return
	}
	s.all(msg{"saved": msg{"rev": it.Rev, "t": now()}})
}

func (s *Session) later(d time.Duration) {
	if s.saveT != nil {
		s.saveT.Stop()
	}
	s.saveT = time.AfterFunc(d, s.save)
}

// tick sends out where everybody is, and a sign of life.
func (s *Session) tick(ctx context.Context) {
	t := time.NewTicker(atEvery)
	defer t.Stop()
	last := time.Now()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		s.mu.Lock()
		if s.moved {
			at := map[int]json.RawMessage{}
			for _, p := range s.folk {
				if p.at != nil && p.conn != nil {
					at[p.ID] = p.at
				}
			}
			s.all(msg{"at": at})
			s.moved = false
		}
		if time.Since(last) > beat {
			s.all(msg{"time": now()})
			last = time.Now()
		}
		s.mu.Unlock()
	}
}

// message is what a browser may send. One field is set per message.
type message struct {
	Do *struct {
		N     int             `json:"n"`
		Steps json.RawMessage `json:"steps"`
	} `json:"do"`
	At    json.RawMessage `json:"at"`
	Say   *string         `json:"say"`
	React *struct {
		E  string          `json:"e"`
		At json.RawMessage `json:"at"`
	} `json:"react"`
	Time   *float64 `json:"time"`
	Listen *bool    `json:"listen"`
	Play   *struct {
		Playing bool            `json:"playing"`
		Pos     float64         `json:"pos"`
		Mode    json.RawMessage `json:"mode"`
	} `json:"play"`
	Get *struct {
		R    float64 `json:"r"`
		Item string  `json:"item"`
		File string  `json:"file"`
	} `json:"get"`
	Put *struct {
		R    float64         `json:"r"`
		Kind string          `json:"kind"`
		Name string          `json:"name"`
		File string          `json:"file"`
		Size int64           `json:"size"`
		Data json.RawMessage `json:"data"`
	} `json:"put"`
	Leave bool     `json:"leave"`
	End   bool     `json:"end"`
	Opts  *Options `json:"opts"`
	Who   *struct {
		ID   int    `json:"id"`
		Role string `json:"role"`
		May  May    `json:"may"`
		Same bool   `json:"same"` // back to the switches everybody has
	} `json:"who"`
	Kick *int    `json:"kick"`
	Song *string `json:"song"`
}

var errTooFast = errors.New("too many messages")

// take handles one text message. An error ends the connection.
func (s *Session) take(p *Person, c *conn, raw []byte) error {
	var m message
	if err := json.Unmarshal(raw, &m); err != nil {
		return errors.New("unreadable message")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ended || p.conn != c {
		return nil
	}
	t := time.Now()
	p.budget = min(200, p.budget+t.Sub(p.filled).Seconds()*80)
	p.filled = t
	if p.budget--; p.budget < 0 {
		return errTooFast
	}
	isHost := p.Role == host
	switch {
	case m.Do != nil:
		s.do(p, m.Do.N, m.Do.Steps)
	case m.At != nil:
		if len(m.At) > 1024 {
			return errors.New("unreadable message")
		}
		p.at, s.moved = m.At, true
	case m.Say != nil:
		if text := clean(*m.Say, 500); text != "" {
			l := chatLine{p.ID, p.Name, text, now()}
			s.chat = append(s.chat, l)
			s.chat = s.chat[max(0, len(s.chat)-chatKept):]
			s.all(msg{"say": l})
		}
	case m.React != nil:
		if slices.Contains(reactions, m.React.E) && len(m.React.At) < 512 {
			s.all(msg{"react": msg{"by": p.ID, "e": m.React.E, "at": m.React.At}})
		}
	case m.Time != nil:
		s.send(p, msg{"clock": []float64{*m.Time, float64(now())}})
	case m.Listen != nil:
		p.Listen = *m.Listen
		if s.person(func(p *Person) bool { return p.Listen }) == nil {
			s.play.Playing = false
		}
		s.tellPeople()
		if p.Listen {
			s.send(p, msg{"play": s.play})
		}
	case m.Play != nil:
		if p.Listen && len(m.Play.Mode) < 300 && m.Play.Pos >= -64 && m.Play.Pos < 1e6 {
			s.play = transport{m.Play.Playing, m.Play.Pos, now() + listenAhead, m.Play.Mode, p.ID}
			s.all(msg{"play": s.play})
		}
	case m.Get != nil:
		s.get(p, m.Get.R, m.Get.Item, m.Get.File)
	case m.Put != nil:
		if err := s.put(p, m.Put.R, Change{Kind: m.Put.Kind, Name: &m.Put.Name, Data: m.Put.Data}, m.Put.File, m.Put.Size); err != nil {
			s.send(p, msg{"nofile": msg{"r": m.Put.R, "why": err.Error()}})
		}
	case m.Leave && !isHost:
		s.leave(p, "")
	case m.End && isHost:
		go s.end("The host ended the session.")
	case m.Opts != nil && isHost:
		if m.Opts.Role != listener {
			m.Opts.Role = editor
		}
		s.opts = *m.Opts
		for _, x := range s.folk {
			if x.Role != host && !x.Own {
				x.May = s.opts.May
			}
		}
		s.all(msg{"opts": s.opts})
		s.tellPeople()
	case m.Who != nil && isHost:
		if x := s.person(func(x *Person) bool { return x.ID == m.Who.ID && x.Role != host }); x != nil && (m.Who.Role == editor || m.Who.Role == listener) {
			if x.Role, x.May, x.Own = m.Who.Role, m.Who.May, !m.Who.Same; m.Who.Same {
				x.May = s.opts.May
			}
			s.tellPeople()
		}
	case m.Kick != nil && isHost:
		if x := s.person(func(x *Person) bool { return x.ID == *m.Kick && x.Role != host }); x != nil {
			s.leave(x, "The host has taken you out of the session.")
			s.opts.Locked = true // or they would come straight back with the same invite
			s.all(msg{"opts": s.opts})
		}
	case m.Song != nil && isHost:
		go func(id string) {
			it, _, err := s.store.get(id)
			if err == nil && !p.sees(it) {
				err = errNotFound
			}
			if err == nil {
				err = s.change(id)
			}
			if err != nil {
				s.mu.Lock()
				defer s.mu.Unlock()
				s.send(p, msg{"note": "That song could not be opened: " + strings.TrimPrefix(err.Error(), "bad request: ")})
			}
		}(*m.Song)
	}
	return nil
}

// do puts a change in line, or refuses all of it.
func (s *Session) do(p *Person, n int, raw json.RawMessage) {
	if n <= p.n {
		return // it arrived before the connection dropped
	}
	p.n = n
	var steps []Step
	err := json.Unmarshal(raw, &steps)
	if err != nil || len(steps) == 0 || len(steps) > 20000 {
		err = errors.New("unreadable change")
	}
	for i := 0; err == nil && i < len(steps); i++ {
		err = checkStep(steps[i])
	}
	if err == nil && p.account != "" && slices.ContainsFunc(steps, func(o Step) bool { return o.Path == "project" }) {
		err = errors.New("move the song to another project when the session is over")
	}
	if err == nil {
		err = permit(p.Role, p.Name, p.May, s.song, steps)
	}
	if err == nil {
		err = checkRoom(s.song, steps)
	}
	var fresh []string
	if err == nil {
		for _, id := range sampleRefs(steps) {
			if s.uses[id] {
				continue
			}
			if it, _, e := s.store.get(id); p.sees == nil || e != nil || it.Deleted != nil || it.Kind == "song" || !p.sees(it) {
				err = errors.New("this sound is not in the session")
				break
			}
			fresh = append(fresh, id)
		}
	}
	if err != nil {
		s.send(p, msg{"no": msg{"n": n, "why": err.Error()}})
		return
	}
	for _, id := range fresh {
		s.uses[id] = true
		it, _, _ := s.store.get(id)
		s.all(msg{"item": trim(it)})
	}
	for _, o := range steps {
		applyStep(s.song, o)
	}
	s.seq++
	s.all(msg{"do": msg{"s": s.seq, "by": p.ID, "n": n, "steps": raw}})
	if t := time.Now(); !s.dirty {
		s.dirty, s.since = true, t
	}
	s.later(max(0, min(saveAfter, time.Until(s.since.Add(12*time.Second)))))
}

// change moves the whole session to another song of the host.
func (s *Session) change(id string) error {
	_, song, err := readSong(s.store, id)
	if err != nil {
		return err
	}
	if !s.store.lock(id, true) {
		return bad("it is open in a session already")
	}
	if _, err := s.store.keepNow(id); err != nil {
		s.store.lock(id, false)
		return err
	}
	s.save()
	s.saving.Lock()
	defer s.saving.Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ended {
		s.store.lock(id, false)
		return nil
	}
	if c, ok := s.toSave(); ok {
		_, _ = s.store.saveLive(s.item, c)
	}
	s.store.lock(s.item, false)
	s.item, s.song, s.dirty = id, song, false
	s.uses = map[string]bool{}
	s.allow(songRefs(song))
	s.play = transport{}
	s.seq++
	it, _, _ := s.store.get(id)
	for _, p := range s.folk {
		s.send(p, msg{"song": msg{"song": song, "item": msg{"id": id, "rev": it.Rev}, "items": s.items(), "seq": s.seq, "n": p.n}})
	}
	return nil
}

func frame(kind byte, r float64, last bool, b []byte) []byte {
	out := make([]byte, 6, 6+len(b))
	out[0] = kind
	binary.BigEndian.PutUint32(out[1:], uint32(r))
	if last {
		out[5] = 1
	}
	return append(out, b...)
}

// get sends a sound that the session uses, in parts, behind everything that is more urgent.
func (s *Session) get(p *Person, r float64, id, name string) {
	path, err := s.store.file(id, name)
	if !s.uses[id] || err != nil {
		s.send(p, msg{"nofile": msg{"r": r, "why": "This sound is not in the session."}})
		return
	}
	c := p.conn
	go func() {
		c.files.Lock() // one after another
		defer c.files.Unlock()
		f, err := os.Open(path)
		if err != nil {
			c.queue([]byte(`{"nofile":{"r":` + string(mustJSON(r)) + `,"why":"This sound cannot be read."}}`))
			return
		}
		defer f.Close()
		st, _ := f.Stat()
		left := st.Size()
		for b := make([]byte, partSize); left > 0; {
			n, err := f.Read(b)
			if n > 0 {
				left -= int64(n)
				if !c.bulk(frame(1, r, left <= 0, b[:n])) {
					return
				}
			}
			if err != nil {
				return
			}
		}
	}()
}

func mustJSON(v any) []byte { b, _ := json.Marshal(v); return b }

// put begins a sound that somebody adds from their own library. The parts follow as binary messages.
func (s *Session) put(p *Person, r float64, c Change, file string, size int64) error {
	switch {
	case p.Role == listener || p.Role == editor && !p.May.Instruments:
		return notAllowed("instruments")
	case !slices.Contains([]string{"sample", "sound", "inst"}, c.Kind) || !fileRe.MatchString(file) || len(c.Data) > 4096:
		return errors.New("not a sound")
	case size <= 0 || size > maxSound:
		return errors.New("this sound is larger than 40 MB")
	case p.Role != host && (s.added+size > maxAdded || s.addN >= maxAddedN):
		return errors.New("this session has no room for more sounds")
	case p.putReq != nil:
		return errors.New("one sound at a time")
	}
	if (c.Kind == "inst") != (filepath.Ext(file) == ".frgi") {
		return errors.New("not a sound")
	}
	f, err := os.CreateTemp(s.store.dir, ".put-*")
	if err != nil {
		return errors.New("the host's computer could not store it")
	}
	s.added += size
	s.addN++
	project, tags := str(s.song["project"]), []string{"from " + p.Name}
	c.Project, c.Tags, c.owner = &project, &tags, s.owner
	if len(c.Data) > 0 {
		c.Data = trim(Item{Data: c.Data}).Data
	}
	p.putReq = &upload{r: r, c: c, file: file, size: size, f: f}
	return nil
}

func (p *Person) dropUpload() {
	if u := p.putReq; u != nil {
		u.f.Close()
		_ = os.Remove(u.f.Name())
		p.putReq = nil
	}
}

// part takes the next piece of a sound.
func (s *Session) part(p *Person, c *conn, b []byte) error {
	if len(b) < 6 || b[0] != 2 {
		return errors.New("unreadable message")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	u := p.putReq
	if s.ended || p.conn != c || u == nil || float64(binary.BigEndian.Uint32(b[1:])) != u.r {
		return nil // of an upload that was refused
	}
	b = b[6:]
	if u.got += int64(len(b)); u.got > u.size {
		return errors.New("more than was announced")
	}
	if _, err := u.f.Write(b); err != nil {
		p.dropUpload()
		s.send(p, msg{"nofile": msg{"r": u.r, "why": "the host's computer could not store it"}})
		return nil
	}
	if u.got < u.size {
		return nil
	}
	defer p.dropUpload()
	it, err := s.store.create(u.c)
	if err == nil {
		if _, err = u.f.Seek(0, 0); err == nil {
			it, err = s.store.upload(it.ID, u.file, newID(), 0, u.size, u.f)
		}
	}
	if err != nil {
		s.send(p, msg{"nofile": msg{"r": u.r, "why": strings.TrimPrefix(err.Error(), "bad request: ")}})
		return nil
	}
	s.uses[it.ID] = true
	s.all(msg{"item": trim(it)})
	s.send(p, msg{"got": msg{"r": u.r, "item": it.ID}})
	return nil
}

// conn is one WebSocket. Text goes first; parts of files wait behind it.
type conn struct {
	ws    *websocket.Conn
	out   chan []byte
	slow  chan []byte
	done  chan struct{}
	once  sync.Once
	why   string
	files sync.Mutex
}

func newConn(ws *websocket.Conn) *conn {
	ws.SetReadLimit(maxMessage)
	return &conn{ws: ws, out: make(chan []byte, 1024), slow: make(chan []byte, 2), done: make(chan struct{})}
}

func (c *conn) close(why string) { c.once.Do(func() { c.why = why; close(c.done) }) }

// finish closes the connection once everything queued has gone out.
func (c *conn) finish() {
	select {
	case c.out <- nil:
	default:
		c.close("")
	}
}

func (c *conn) queue(b []byte) {
	select {
	case c.out <- b:
	default:
		c.close("too slow") // they come back and get the song as it is by then
	}
}

func (c *conn) bulk(b []byte) bool {
	select {
	case c.slow <- b:
		return true
	case <-c.done:
		return false
	}
}

func (c *conn) write(ctx context.Context) {
	defer c.ws.CloseNow()
	put := func(t websocket.MessageType, b []byte) bool {
		ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		return c.ws.Write(ctx, t, b) == nil
	}
	text := func(b []byte) bool {
		if b == nil {
			_ = c.ws.Close(websocket.StatusNormalClosure, "")
			return false
		}
		return put(websocket.MessageText, b)
	}
	for {
		select {
		case b := <-c.out:
			if !text(b) {
				return
			}
			continue
		default:
		}
		select {
		case b := <-c.out:
			if !text(b) {
				return
			}
		case b := <-c.slow:
			if !put(websocket.MessageBinary, b) {
				return
			}
		case <-c.done:
			_ = c.ws.Close(websocket.StatusPolicyViolation, c.why)
			return
		case <-ctx.Done():
			return
		}
	}
}

const protocol = 2 // 2: instruments with a soft end (0.6), which older ones refuse

type hello struct {
	V     int    `json:"v"`
	Name  string `json:"name"`
	Token string `json:"token"`
	Key   string `json:"key"`
	visitor
}

// visitor is who a connection belongs to, apart from what it says about itself.
type visitor struct {
	sees    func(Item) bool // the sounds of the library they may use; nil for people from outside
	account string
	name    string   // of the account, instead of the one they give
	missed  func()   // called for a wrong invite
	only    *Session // the one session they may enter, when they came through its door
}

// talk serves one connection until it ends.
func (h *Hub) talk(ctx context.Context, ws *websocket.Conn, v visitor) {
	c := newConn(ws)
	defer ws.CloseNow()
	refuse := func(why string) {
		_ = ws.Write(ctx, websocket.MessageText, mustJSON(msg{"out": why}))
		_ = ws.Close(websocket.StatusNormalClosure, "")
	}
	first, cancel := context.WithTimeout(ctx, 15*time.Second)
	_, raw, err := ws.Read(first)
	cancel()
	var m struct{ Hello *hello }
	if err != nil || json.Unmarshal(raw, &m) != nil || m.Hello == nil {
		return
	}
	if m.Hello.V != protocol {
		refuse("Your Fragor and the host's are different versions. Both need the newest one.")
		return
	}
	m.Hello.visitor = v
	if v.name != "" {
		m.Hello.Name = v.name
	}
	s := h.byKey(m.Hello.Key)
	if s == nil {
		s = h.byToken(m.Hello.Token)
	}
	if v.only != nil {
		s = v.only
	}
	if s == nil {
		if v.missed != nil {
			v.missed()
		}
		refuse("This session has ended, or the invite is wrong.")
		return
	}
	p, err := s.join(c, *m.Hello)
	if err != nil {
		refuse(strings.ToUpper(err.Error()[:1]) + err.Error()[1:] + ".")
		return
	}
	wctx, stop := context.WithCancel(ctx)
	defer stop()
	go c.write(wctx)
	go func() { // notices a line that went dead
		for {
			select {
			case <-wctx.Done():
				return
			case <-time.After(2 * beat):
			}
			pc, cancel := context.WithTimeout(wctx, 2*beat)
			if ws.Ping(pc) != nil {
				ws.CloseNow()
			}
			cancel()
		}
	}()
	for {
		t, b, err := ws.Read(ctx)
		if err != nil {
			s.gone(p, c, slices.Contains([]websocket.StatusCode{websocket.StatusGoingAway, 4001}, websocket.CloseStatus(err)))
			c.close("")
			return
		}
		if t == websocket.MessageBinary {
			err = s.part(p, c, b)
		} else {
			err = s.take(p, c, b)
		}
		if err != nil {
			s.gone(p, c, false)
			c.close(err.Error())
			<-time.After(100 * time.Millisecond)
			return
		}
	}
}

// drop takes an account out of every session, and ends those it hosts.
func (h *Hub) drop(account string) {
	h.mu.Lock()
	l := []*Session{}
	for _, s := range h.all {
		l = append(l, s)
	}
	h.mu.Unlock()
	for _, s := range l {
		if s.owner == account {
			s.end("The host has left.")
			continue
		}
		s.mu.Lock()
		for {
			p := s.person(func(p *Person) bool { return p.account == account && account != "" })
			if p == nil {
				break
			}
			s.leave(p, "Your account has been closed.")
		}
		s.mu.Unlock()
	}
}
