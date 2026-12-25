package main

import (
	"archive/zip"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"os"
	"path"
	"slices"
	"strings"
	"time"
)

// PackFile is one sound file of a game pack.
type PackFile struct {
	Path      string  `json:"path"`
	Seconds   float64 `json:"seconds,omitempty"`
	Rate      int     `json:"sample_rate,omitempty"`
	Channels  int     `json:"channels,omitempty"`
	Bytes     int64   `json:"bytes"`
	Sum       string  `json:"sha256"`
	Section   string  `json:"section,omitempty"`
	Stem      string  `json:"stem,omitempty"`
	Loop      bool    `json:"loop"`
	LoopStart int64   `json:"loop_start,omitempty"` // in samples; a loop always runs over the whole file
	LoopEnd   int64   `json:"loop_end,omitempty"`
	LUFS      float64 `json:"lufs,omitempty"`
	item, src string
}

// PackItem is one sound or piece of music, with all its variations, sections and stems.
type PackItem struct {
	ID    string     `json:"id"`
	Name  string     `json:"name"`
	Kind  string     `json:"kind"`
	Tags  []string   `json:"tags"`
	BPM   float64    `json:"bpm,omitempty"`
	Files []PackFile `json:"files"`
}

// Pack is what pack.json in a game pack says.
type Pack struct {
	Format  string     `json:"format"`
	Version int        `json:"version"`
	Project string     `json:"project"`
	Made    time.Time  `json:"made"`
	Items   []PackItem `json:"items"`
}

type itemData struct {
	BPM   float64 `json:"bpm"`
	Loop  any     `json:"loop"` // of an effect: it repeats without end
	LUFS  float64 `json:"lufs"`
	Takes []struct {
		File    string  `json:"file"`
		Section string  `json:"section"`
		Stem    string  `json:"stem"`
		Loop    bool    `json:"loop"`
		LUFS    float64 `json:"lufs"`
	} `json:"takes"`
}

func split(name string) (base, ext string) {
	ext = path.Ext(name)
	return strings.TrimSuffix(name, ext), strings.ToLower(ext)
}

// pack lists the finished sounds and music of one project. wav takes the WAV files where there are any, else the OGG.
func (s *Store) pack(project string, wav bool, may func(Item) bool) Pack {
	p := Pack{Format: "fragor-pack", Version: 1, Project: project, Made: time.Now().UTC().Truncate(time.Second), Items: []PackItem{}}
	items := s.list(func(it *Item) bool {
		return it.Deleted == nil && len(it.Files) > 0 && (it.Kind == "sound" || it.Kind == "music") && strings.EqualFold(it.Project, project)
	})
	items = slices.DeleteFunc(items, func(it Item) bool { return !may(it) })
	slices.SortFunc(items, func(a, b Item) int {
		if c := strings.Compare(a.Kind, b.Kind); c != 0 {
			return c
		}
		return strings.Compare(strings.ToLower(a.Name)+a.ID, strings.ToLower(b.Name)+b.ID)
	})
	taken := map[string]bool{}
	for _, it := range items {
		var d itemData
		_ = json.Unmarshal(it.Data, &d)
		best := map[string]File{}
		rank := func(name string) int {
			_, ext := split(name)
			if (ext == ".wav") == wav {
				return 2
			}
			if ext == ".ogg" || ext == ".wav" {
				return 1
			}
			return 0
		}
		order := []string{}
		for _, f := range it.Files {
			b, _ := split(f.Name)
			old, ok := best[b]
			if !ok {
				order = append(order, b)
			}
			if !ok || rank(f.Name) > rank(old.Name) {
				best[b] = f
			}
		}
		slices.Sort(order)
		out := PackItem{ID: it.ID, Name: it.Name, Kind: it.Kind, Tags: it.Tags, BPM: d.BPM}
		dir := map[string]string{"sound": "sounds", "music": "music"}[it.Kind]
		for _, b := range order {
			f := best[b]
			q := PackFile{Path: dir + "/" + f.Name, Bytes: f.Size, Sum: f.Sum, item: it.ID, src: f.Name}
			if key := strings.ToLower(q.Path); taken[key] { // two items may hold files of one name
				q.Path = dir + "/" + b + "_" + it.ID[:min(6, len(it.ID))] + path.Ext(f.Name)
			}
			taken[strings.ToLower(q.Path)] = true
			q.LUFS = d.LUFS
			q.Loop = d.Loop != nil && d.Loop != false || strings.HasSuffix(b, "_loop") || strings.Contains(b, "_loop_")
			for _, t := range d.Takes {
				if t.File == b {
					q.Section, q.Stem, q.Loop, q.LUFS = t.Section, t.Stem, t.Loop, t.LUFS
				}
			}
			if n, rate, ch, err := s.measure(it.ID, f.Name); err == nil {
				q.Rate, q.Channels, q.Seconds = rate, ch, float64(n*1000/int64(rate))/1000
				if q.Loop {
					q.LoopEnd = n
				}
			}
			out.Files = append(out.Files, q)
		}
		p.Items = append(p.Items, out)
	}
	return p
}

// measure reads length, rate and channels from the file itself. MP3 is not measured.
func (s *Store) measure(id, name string) (samples int64, rate, channels int, err error) {
	p, err := s.file(id, name)
	if err != nil {
		return 0, 0, 0, err
	}
	f, err := os.Open(p)
	if err != nil {
		return 0, 0, 0, err
	}
	defer f.Close()
	head := make([]byte, 64)
	if _, err = io.ReadFull(f, head); err != nil {
		return 0, 0, 0, err
	}
	odd := errors.New("not a sound file this can measure")
	switch {
	case string(head[:4]) == "RIFF" && string(head[8:12]) == "WAVE":
		var align int
		for at := int64(12); ; {
			h := make([]byte, 24)
			if n, _ := f.ReadAt(h, at); n < 8 {
				return 0, 0, 0, odd
			}
			size := int64(binary.LittleEndian.Uint32(h[4:]))
			switch string(h[:4]) {
			case "fmt ":
				channels, rate, align = int(binary.LittleEndian.Uint16(h[10:])), int(binary.LittleEndian.Uint32(h[12:])), int(binary.LittleEndian.Uint16(h[20:]))
			case "data":
				if align <= 0 || rate <= 0 {
					return 0, 0, 0, odd
				}
				return size / int64(align), rate, channels, nil
			}
			at += 8 + size + size&1
		}
	case string(head[:4]) == "OggS" && string(head[29:35]) == "vorbis":
		channels, rate = int(head[39]), int(binary.LittleEndian.Uint32(head[40:]))
		st, err := f.Stat()
		if err != nil || rate <= 0 {
			return 0, 0, 0, odd
		}
		tail := make([]byte, min(st.Size(), 1<<17)) // the last page says how many samples there are
		if _, err = f.ReadAt(tail, st.Size()-int64(len(tail))); err != nil && !errors.Is(err, io.EOF) {
			return 0, 0, 0, err
		}
		i := strings.LastIndex(string(tail), "OggS")
		if i < 0 || i+14 > len(tail) {
			return 0, 0, 0, odd
		}
		return int64(binary.LittleEndian.Uint64(tail[i+6:])), rate, channels, nil
	}
	return 0, 0, 0, odd
}

func (p Pack) readme() string {
	var b strings.Builder
	fmt.Fprintf(&b, "Sound pack: %s\nMade with Fragor on %s\n\npack.json says the same as this file, for programs.\nA file marked \"loop\" repeats without a gap from its last sample to its first.\n", p.Project, p.Made.Format("2 January 2006"))
	kind := ""
	for _, it := range p.Items {
		if it.Kind != kind {
			kind = it.Kind
			fmt.Fprintf(&b, "\n%s\n", map[string]string{"sound": "SOUNDS", "music": "MUSIC"}[kind])
		}
		fmt.Fprintf(&b, "\n%s", it.Name)
		if it.BPM > 0 && it.Kind == "music" {
			fmt.Fprintf(&b, ", %g beats a minute", it.BPM)
		}
		b.WriteString("\n")
		for _, f := range it.Files {
			fmt.Fprintf(&b, "  %-52s", f.Path)
			if f.Seconds > 0 {
				fmt.Fprintf(&b, " %7.2f s", f.Seconds)
			}
			for _, x := range []string{f.Section, f.Stem} {
				if x != "" {
					b.WriteString("  " + x)
				}
			}
			if f.Loop {
				b.WriteString("  loop")
			}
			b.WriteString("\n")
		}
	}
	return b.String()
}

// sendPack streams the pack as a ZIP. Sound files are packed already, so they are stored as they are.
func sendPack(w http.ResponseWriter, s *Store, project string, wav bool, may func(Item) bool) {
	p := s.pack(project, wav, may)
	if len(p.Items) == 0 {
		reply(w, 404, map[string]string{"error": "this project has no finished sounds or music yet"})
		return
	}
	name := strings.Trim(strings.Map(func(r rune) rune {
		if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' {
			return r
		}
		return '_'
	}, strings.ToLower(project)), "_")
	if name == "" {
		name = "project"
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name + "_sounds.zip"}))
	z := zip.NewWriter(w)
	add := func(name string, method uint16, r io.Reader) error {
		f, err := z.CreateHeader(&zip.FileHeader{Name: name, Method: method, Modified: p.Made})
		if err == nil {
			_, err = io.Copy(f, r)
		}
		return err
	}
	js, _ := json.MarshalIndent(p, "", "  ")
	err := errors.Join(add("pack.json", zip.Deflate, strings.NewReader(string(js))), add("README.txt", zip.Deflate, strings.NewReader(p.readme())))
	for _, it := range p.Items {
		for _, q := range it.Files {
			if err != nil {
				break
			}
			var src string
			if src, err = s.file(q.item, q.src); err != nil {
				break
			}
			var f fs.File
			if f, err = os.Open(src); err != nil {
				break
			}
			err = add(q.Path, zip.Store, f)
			f.Close()
		}
	}
	if err == nil {
		err = z.Close()
	}
	if err != nil { // a cut connection tells the reader that the file is not whole
		log.Print("pack: ", err)
		panic(http.ErrAbortHandler)
	}
}
