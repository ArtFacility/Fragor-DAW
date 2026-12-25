package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"

	"fragor/plugapi"
)

// Plugins of this computer, for the app only. They are never opened in this process but in a helper: a plugin that
// crashes or hangs takes only the helper with it. Pages name plugins by their key, never by a path.

// pluginFile is what was found in one file. It is kept between starts, because opening them all takes a while.
type pluginFile struct {
	Path  string          `json:"path"`
	Size  int64           `json:"size"`
	Time  time.Time       `json:"time"`
	Found []plugapi.About `json:"found"`
	Why   string          `json:"why,omitempty"` // it can't be used
}

// key names one of its plugins to pages, and in songs.
func (f pluginFile) key(a plugapi.About) string {
	return plugapi.Module(f.Path, runtime.GOOS, runtime.GOARCH) + ":" + a.ID
}

type plugins struct {
	dir  string // where the helper and the list are kept
	mu   sync.Mutex
	list []pluginFile
	scan sync.Mutex
	talk sync.Mutex // one question at a time
	open *helperProc
}

type helperProc struct {
	cmd  *exec.Cmd
	in   io.WriteCloser
	out  *bufio.Reader
	said *tail
	once sync.Once
}

// tail keeps the end of what a plugin prints.
type tail struct {
	mu sync.Mutex
	b  []byte
}

func (t *tail) Write(b []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if len(t.b) < 4000 { // the beginning says why, the rest is noise
		t.b = append(t.b, b[:min(len(b), 4000-len(t.b))]...)
	}
	return len(b), nil
}

func openPlugins(dir string) *plugins {
	p := &plugins{dir: dir}
	if b, err := os.ReadFile(p.file()); err == nil {
		_ = json.Unmarshal(b, &p.list)
	}
	return p
}

func (p *plugins) file() string { return filepath.Join(p.dir, "plugins.json") }

func (p *plugins) start() (*helperProc, error) {
	path, args, err := helper(p.dir)
	if h := os.Getenv("FRAGOR_PLUGIN_HOST"); h != "" { // for the tests
		l := strings.Split(h, "|")
		path, args, err = l[0], l[1:], nil
	}
	if err != nil {
		return nil, err
	}
	h := &helperProc{cmd: exec.Command(path, args...), said: &tail{}}
	h.cmd.Dir, h.cmd.Stderr = p.dir, h.said
	hidden(h.cmd)
	if h.in, err = h.cmd.StdinPipe(); err != nil {
		return nil, err
	}
	out, err := h.cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	h.out = bufio.NewReaderSize(out, 1<<16)
	return h, h.cmd.Start()
}

func (h *helperProc) end() {
	h.once.Do(func() {
		_ = h.in.Close() // it stops by itself then
		t := time.AfterFunc(2*time.Second, func() { _ = h.cmd.Process.Kill() })
		go func() { _ = h.cmd.Wait(); t.Stop() }()
	})
}

var errPlugin = errors.New("the plugin crashed. Fragor and your song are fine; open it again to go on")

func (h *helperProc) ask(a plugapi.Ask, wait time.Duration) (r plugapi.Answer, raw []byte, err error) {
	late := time.AfterFunc(wait, func() { _ = h.cmd.Process.Kill() })
	defer func() {
		if !late.Stop() && err != nil {
			err = errors.New("the plugin did not answer and was closed")
		}
	}()
	b, err := json.Marshal(a)
	if err != nil {
		return r, nil, err
	}
	if _, err = h.in.Write(append(b, '\n')); err != nil {
		return r, nil, errPlugin
	}
	line, err := h.out.ReadBytes('\n')
	if err != nil || json.Unmarshal(line, &r) != nil || r.Bytes < 0 || r.Bytes > 1<<30 {
		h.said.mu.Lock()
		log.Printf("plugin: %.600s", h.said.b)
		h.said.mu.Unlock()
		return r, nil, errPlugin
	}
	raw = make([]byte, r.Bytes)
	if _, err = io.ReadFull(h.out, raw); err != nil {
		return r, nil, errPlugin
	}
	if r.Error != "" {
		return r, nil, bad("%s", r.Error)
	}
	return r, raw, nil
}

// look goes through the folders and opens every file that is new or has changed, each in a helper of its own.
func (p *plugins) look() []pluginFile {
	p.scan.Lock()
	defer p.scan.Unlock()
	p.mu.Lock()
	was := p.list
	p.mu.Unlock()
	list, seen := []pluginFile{}, map[string]bool{}
	for _, dir := range plugapi.Folders(os.Getenv, runtime.GOOS) {
		_ = filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
			if err != nil || plugapi.Module(path, runtime.GOOS, runtime.GOARCH) == "" || seen[path] || len(list) > 2000 {
				return nil
			}
			st, err := os.Stat(path)
			if err != nil || st.IsDir() {
				return nil
			}
			seen[path] = true
			i := slices.IndexFunc(was, func(f pluginFile) bool {
				return f.Path == path && f.Size == st.Size() && f.Time.Equal(st.ModTime()) && f.Why == ""
			})
			if i >= 0 {
				list = append(list, was[i])
				return nil
			}
			f := pluginFile{Path: path, Size: st.Size(), Time: st.ModTime(), Found: []plugapi.About{}}
			if h, err := p.start(); err != nil {
				f.Why = err.Error()
			} else {
				r, _, err := h.ask(plugapi.Ask{Do: "scan", File: path}, 30*time.Second)
				h.end()
				if err != nil {
					f.Why = err.Error()
				} else if r.Found != nil {
					f.Found = r.Found
				}
			}
			list = append(list, f)
			return nil
		})
	}
	p.mu.Lock()
	p.list = list
	p.mu.Unlock()
	if err := writeJSONFile(p.file(), list); err != nil {
		log.Print("the list of plugins: ", err)
	}
	return list
}

type pluginEntry struct {
	plugapi.About
	Key string `json:"key"`
}

type pluginProblem struct {
	File string `json:"file"`
	Why  string `json:"why"`
}

func (p *plugins) find(key string) (string, string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, f := range p.list {
		for _, a := range f.Found {
			if f.key(a) == key {
				return f.Path, a.ID
			}
		}
	}
	return "", ""
}

func (p *plugins) close() {
	p.talk.Lock()
	defer p.talk.Unlock()
	if p.open != nil {
		p.open.end()
		p.open = nil
	}
}

// ask puts a question to the open plugin.
func (p *plugins) ask(a plugapi.Ask, wait time.Duration) (plugapi.Answer, []byte, error) {
	p.talk.Lock()
	defer p.talk.Unlock()
	return p.askNow(a, wait)
}

func (p *plugins) askNow(a plugapi.Ask, wait time.Duration) (plugapi.Answer, []byte, error) {
	if p.open == nil {
		return plugapi.Answer{}, nil, bad("no plugin is open")
	}
	r, raw, err := p.open.ask(a, wait)
	if err != nil && !errors.Is(err, errBad) { // the helper is gone
		p.open.end()
		p.open = nil
		err = bad("%s", err.Error())
	}
	return r, raw, err
}

func (p *plugins) routes(m *http.ServeMux) {
	on := func(route string, f func(w http.ResponseWriter, r *http.Request) error) {
		m.Handle(route, http.NewCrossOriginProtection().Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if err := f(w, r); err != nil {
				fail(w, err)
			}
		})))
	}
	on("GET /api/plugins", func(w http.ResponseWriter, r *http.Request) error {
		files := []pluginEntry{}
		problems := []pluginProblem{}
		have := map[string]bool{}
		for _, f := range p.look() {
			if f.Why != "" {
				problems = append(problems, pluginProblem{filepath.Base(f.Path), f.Why})
			}
			for _, a := range f.Found {
				if key := f.key(a); !have[key] {
					have[key] = true
					files = append(files, pluginEntry{a, key})
				}
			}
		}
		reply(w, 200, msg{"plugins": files, "problems": problems, "folders": plugapi.Folders(os.Getenv, runtime.GOOS)})
		return nil
	})
	type asked struct {
		Key   string         `json:"key"`
		State []byte         `json:"state"`
		ID    uint32         `json:"id"`
		Value float64        `json:"value"`
		Notes []plugapi.Note `json:"notes"`
		Secs  float64        `json:"secs"`
		Rate  float64        `json:"rate"`
		BPM   float64        `json:"bpm"`
		Title string         `json:"title"`
		Show  bool           `json:"show"`
	}
	post := func(name string, f func(w http.ResponseWriter, a asked) error) {
		on("POST /api/plugins/"+name, func(w http.ResponseWriter, r *http.Request) error {
			var a asked
			if !body(w, r, 64<<20, &a) {
				return nil
			}
			return f(w, a)
		})
	}
	tell := func(w http.ResponseWriter, a plugapi.Ask, wait time.Duration) error {
		r, _, err := p.ask(a, wait)
		if err == nil {
			reply(w, 200, r)
		}
		return err
	}
	raw := func(w http.ResponseWriter, a plugapi.Ask, wait time.Duration) error {
		_, b, err := p.ask(a, wait)
		if err == nil {
			w.Header().Set("Content-Type", "application/octet-stream")
			w.Header().Set("Cache-Control", "no-store")
			_, _ = w.Write(b)
		}
		return err
	}
	post("open", func(w http.ResponseWriter, a asked) error {
		file, id := p.find(a.Key)
		if file == "" {
			p.look()
			if file, id = p.find(a.Key); file == "" {
				return bad("this plugin is not on this computer")
			}
		}
		p.close()
		h, err := p.start()
		if err != nil {
			return bad("%s", err.Error())
		}
		p.talk.Lock()
		defer p.talk.Unlock()
		if p.open != nil {
			p.open.end()
		}
		p.open = h
		r, _, err := p.askNow(plugapi.Ask{Do: "open", File: file, ID: id, State: a.State}, time.Minute)
		if err != nil {
			if p.open != nil {
				p.open.end()
				p.open = nil
			}
			return err
		}
		reply(w, 200, r)
		return nil
	})
	post("set", func(w http.ResponseWriter, a asked) error {
		return tell(w, plugapi.Ask{Do: "set", Param: a.ID, Value: a.Value}, 20*time.Second)
	})
	post("params", func(w http.ResponseWriter, a asked) error {
		return tell(w, plugapi.Ask{Do: "params"}, 20*time.Second)
	})
	post("window", func(w http.ResponseWriter, a asked) error {
		do := "hide"
		if a.Show {
			do = "show"
		}
		return tell(w, plugapi.Ask{Do: do, Title: fmt.Sprintf("%.80s", a.Title)}, time.Minute)
	})
	post("render", func(w http.ResponseWriter, a asked) error {
		return raw(w, plugapi.Ask{Do: "render", Notes: a.Notes, Secs: a.Secs, Rate: a.Rate, BPM: a.BPM}, 3*time.Minute)
	})
	post("state", func(w http.ResponseWriter, a asked) error {
		return raw(w, plugapi.Ask{Do: "state"}, 30*time.Second)
	})
	post("close", func(w http.ResponseWriter, a asked) error {
		p.close()
		reply(w, 200, msg{})
		return nil
	})
	on("GET /api/plugins/now", func(w http.ResponseWriter, r *http.Request) error {
		if !p.talk.TryLock() {
			reply(w, 200, msg{"busy": true})
			return nil
		}
		defer p.talk.Unlock()
		if p.open == nil {
			reply(w, 200, msg{"gone": true})
			return nil
		}
		a, _, err := p.askNow(plugapi.Ask{Do: "now"}, 5*time.Minute) // a menu that is open in the plugin holds it up
		if err != nil {
			reply(w, 200, msg{"gone": true, "why": err.Error()})
			return nil
		}
		reply(w, 200, a)
		return nil
	})
}
