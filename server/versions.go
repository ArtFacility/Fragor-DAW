package main

import (
	"encoding/json"
	"errors"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Older versions of a song: the file as it was before a stretch of work, at most every versionEvery, in versions/<milliseconds>.json.
const (
	versionEvery = 10 * time.Minute
	versionsKept = 20
)

func (s *Store) versions(id string) []int64 {
	es, _ := os.ReadDir(s.path(id, "versions"))
	out := []int64{}
	for _, e := range es {
		if t, err := strconv.ParseInt(strings.TrimSuffix(e.Name(), ".json"), 10, 64); err == nil {
			out = append(out, t)
		}
	}
	slices.Sort(out)
	return out
}

// keepVersion copies the stored song aside before it is replaced. The time is when it was last changed.
func (s *Store) keepVersion(it *Item, always bool) error {
	old := s.versions(it.ID)
	at := it.Updated.UnixMilli()
	if slices.Contains(old, at) || !always && len(old) > 0 && s.now().UnixMilli()-s.keptAt[it.ID] < versionEvery.Milliseconds() {
		return nil
	}
	b, err := os.ReadFile(s.path(it.ID, "doc.json"))
	if errors.Is(err, os.ErrNotExist) {
		return nil // nothing was saved yet
	}
	if err == nil {
		err = os.MkdirAll(s.path(it.ID, "versions"), 0o750)
	}
	if err == nil {
		err = writeFile(s.path(it.ID, "versions", strconv.FormatInt(at, 10)+".json"), b)
	}
	if err != nil {
		return err
	}
	s.keptAt[it.ID] = s.now().UnixMilli()
	for len(old) >= versionsKept {
		_ = os.Remove(s.path(it.ID, "versions", strconv.FormatInt(old[0], 10)+".json"))
		old = old[1:]
	}
	return nil
}

// keepNow puts the song as it is now among the older versions.
func (s *Store) keepNow(id string) ([]int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	it := s.items[id]
	if it == nil {
		return nil, errNotFound
	}
	err := s.keepVersion(it, true)
	return s.versions(id), err
}

func (s *Store) version(id string, at int64) (json.RawMessage, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.items[id] == nil || !slices.Contains(s.versions(id), at) {
		return nil, errNotFound
	}
	return os.ReadFile(s.path(id, "versions", strconv.FormatInt(at, 10)+".json"))
}

// renameProject moves everything of a project, the bin and requests included, to another name. The revisions stay,
// so a song that is open somewhere can still be saved.
func (s *Store) renameProject(from, to string) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if from, to = clean(from, 80), clean(to, 80); from == "" || to == "" {
		return 0, bad("a project needs a name")
	}
	n := 0
	for id, it := range s.items {
		if it.Project != from {
			continue
		}
		c := *it
		c.Project = to
		if err := writeJSONFile(s.path(id, "item.json"), c); err != nil {
			return n, err
		}
		*it = c
		n++
	}
	rs := slices.Clone(s.requests)
	for i, r := range rs {
		if r.Project == from {
			c := *r
			c.Project = to
			rs[i] = &c
		}
	}
	return n, s.saveRequests(rs)
}
