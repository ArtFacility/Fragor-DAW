package main

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"sync"
)

// Settings of the app: how this computer lets others in.
type Settings struct {
	mu   sync.Mutex
	file string
	v    settingsV
}

type settingsV struct {
	Relay    string `json:"relay"`
	Password string `json:"password,omitempty"` // for hosting on that relay
	Address  string `json:"address"`            // of this computer, as seen from outside
	Port     int    `json:"port"`
	Way      string `json:"way"` // the one used last
	// Looking for updates: see updates.go.
	NoUpdates bool     `json:"noUpdates,omitempty"`
	Skipped   string   `json:"skipped,omitempty"`
	Looked    int64    `json:"looked,omitempty"`
	Latest    *release `json:"latest,omitempty"`
}

func openSettings(dir string) *Settings {
	s := &Settings{file: filepath.Join(dir, "settings.json")}
	if b, err := os.ReadFile(s.file); err == nil {
		_ = json.Unmarshal(b, &s.v) // a damaged file means the usual settings
	}
	return s
}

func (s *Settings) get() settingsV {
	if s == nil {
		return settingsV{}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.v
}

// shown leaves the password out: the page only needs to know that there is one.
func (s *Settings) shown() msg {
	v := s.get()
	return msg{"relay": v.Relay, "password": v.Password != "", "address": v.Address, "port": v.Port, "way": v.Way}
}

func (s *Settings) set(f func(*settingsV)) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	f(&s.v)
	return writeJSONFile(s.file, s.v)
}

func (s *Settings) routes(m *http.ServeMux) {
	m.HandleFunc("PUT /api/settings/relay", func(w http.ResponseWriter, r *http.Request) {
		var q struct{ Relay string }
		if !body(w, r, 1<<12, &q) {
			return
		}
		addr := ""
		if q.Relay != "" {
			u, err := relayURL(q.Relay)
			if err != nil {
				fail(w, bad("%s", err))
				return
			}
			addr = u.String()
		}
		if err := s.set(func(v *settingsV) {
			if v.Relay != addr {
				v.Relay, v.Password = addr, ""
			}
		}); err != nil {
			fail(w, err)
			return
		}
		reply(w, 200, s.shown())
	})
}
