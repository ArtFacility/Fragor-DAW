// Package plugapi is what Fragor and the process that opens plugins say to each other: one line of JSON each way, and
// after an answer as many bytes as it says.
package plugapi

import (
	"path/filepath"
	"strings"
)

// About is what a plugin says of itself.
type About struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Vendor   string   `json:"vendor"`
	Version  string   `json:"version"`
	Features []string `json:"features"`
}

// Param is one knob of a plugin.
type Param struct {
	ID      uint32  `json:"id"`
	Name    string  `json:"name"`
	Group   string  `json:"group"`
	Min     float64 `json:"min"`
	Max     float64 `json:"max"`
	Default float64 `json:"def"`
	Value   float64 `json:"value"`
	Text    string  `json:"text"`
	Steps   bool    `json:"steps,omitempty"`
}

// Note is one key pressed: when and for how long in seconds, which one, and how hard from 0 to 1.
type Note struct {
	T float64 `json:"t"`
	D float64 `json:"d"`
	K int     `json:"k"`
	V float64 `json:"v"`
}

type Ask struct {
	Do    string  `json:"do"`
	File  string  `json:"file,omitempty"`
	ID    string  `json:"id,omitempty"`
	State []byte  `json:"state,omitempty"`
	Param uint32  `json:"param,omitempty"`
	Value float64 `json:"value,omitempty"`
	Notes []Note  `json:"notes,omitempty"`
	Secs  float64 `json:"secs,omitempty"`
	Rate  float64 `json:"rate,omitempty"`
	BPM   float64 `json:"bpm,omitempty"`
	Title string  `json:"title,omitempty"`
}

type Answer struct {
	Error   string  `json:"error,omitempty"`
	Found   []About `json:"found,omitempty"`
	Params  []Param `json:"params,omitempty"`
	Text    string  `json:"text,omitempty"`
	Window  bool    `json:"window"` // it has one that opens here
	Shown   bool    `json:"shown"`
	Changed int64   `json:"changed"` // goes up when something was turned in the window
	Bytes   int     `json:"bytes,omitempty"`
}

// Folders says where CLAP and VST3 plugins are kept on this computer.
func Folders(env func(string) string, goos string) []string {
	sep, out := ":", []string{}
	for _, kind := range []string{"CLAP", "VST3"} {
		if goos == "windows" {
			sep = ";"
			for _, x := range [][2]string{{"COMMONPROGRAMFILES", kind}, {"LOCALAPPDATA", "Programs/Common/" + kind}} {
				if d := env(x[0]); d != "" {
					out = append(out, filepath.Join(d, filepath.FromSlash(x[1])))
				}
			}
		} else {
			low := strings.ToLower(kind)
			if d := env("HOME"); d != "" {
				out = append(out, d+"/."+low)
			}
			out = append(out, "/usr/lib/"+low, "/usr/local/lib/"+low, "/usr/lib64/"+low)
		}
	}
	for _, d := range strings.Split(env("CLAP_PATH"), sep) {
		if d != "" {
			out = append(out, d)
		}
	}
	return out
}

// Module says whether a file is a plugin for this computer, and of which format. A VST3 plugin is usually a folder,
// X.vst3/Contents/x86_64-win/X.vst3, with a part for each kind of computer; on Windows it may also be a single file.
func Module(path, goos, arch string) string {
	parts := strings.Split(filepath.ToSlash(path), "/")
	name, n := parts[len(parts)-1], len(parts)
	ext := strings.ToLower(filepath.Ext(name))
	if ext == ".clap" {
		return "clap"
	}
	machine := map[string]string{"amd64": "x86_64", "arm64": "aarch64"}[arch]
	want, tail := ".so", "-linux"
	if goos == "windows" {
		want, tail = ".vst3", "-win"
		if arch == "arm64" {
			machine = "arm64"
		}
	}
	if ext != want {
		return ""
	}
	if n >= 4 && strings.EqualFold(parts[n-3], "Contents") && strings.EqualFold(filepath.Ext(parts[n-4]), ".vst3") {
		if strings.EqualFold(parts[n-2], machine+tail) && strings.EqualFold(strings.TrimSuffix(name, filepath.Ext(name)), strings.TrimSuffix(parts[n-4], filepath.Ext(parts[n-4]))) {
			return "vst3"
		}
		return ""
	}
	for _, p := range parts[:n-1] { // something else inside such a folder
		if strings.EqualFold(filepath.Ext(p), ".vst3") {
			return ""
		}
	}
	if goos == "windows" {
		return "vst3"
	}
	return ""
}
