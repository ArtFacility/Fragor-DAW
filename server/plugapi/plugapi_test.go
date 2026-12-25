package plugapi

import (
	"slices"
	"testing"
)

func TestFolders(t *testing.T) {
	env := map[string]string{"COMMONPROGRAMFILES": "C", "LOCALAPPDATA": "L", "HOME": "/h", "CLAP_PATH": "a;b"}
	get := func(k string) string { return env[k] }
	if l := Folders(get, "windows"); len(l) != 6 || l[5] != "b" {
		t.Error(l)
	}
	if l := Folders(get, "linux"); l[0] != "/h/.clap" || !slices.Contains(l, "/h/.vst3") || !slices.Contains(l, "/usr/lib/vst3") || l[len(l)-1] != "a;b" {
		t.Error(l)
	}
}

func TestModule(t *testing.T) {
	for _, c := range [][4]string{
		{"/p/a.clap", "linux", "amd64", "clap"},
		{"/p/A.vst3", "windows", "amd64", "vst3"},
		{"/p/A.vst3/Contents/x86_64-win/A.vst3", "windows", "amd64", "vst3"},
		{"/p/A.vst3/Contents/x86-win/A.vst3", "windows", "amd64", ""},
		{"/p/A.vst3/Contents/arm64-win/A.vst3", "windows", "arm64", "vst3"},
		{"/p/A.vst3/Contents/Resources/B.vst3", "windows", "amd64", ""},
		{"/p/A.vst3/Contents/x86_64-linux/A.so", "linux", "amd64", "vst3"},
		{"/p/A.vst3/Contents/x86_64-linux/helper.so", "linux", "amd64", ""},
		{"/p/A.vst3/Contents/aarch64-linux/A.so", "linux", "amd64", ""},
		{"/p/A.vst3/Contents/aarch64-linux/A.so", "linux", "arm64", "vst3"},
		{"/p/libx.so", "linux", "amd64", ""},
		{"/p/readme.txt", "linux", "amd64", ""},
	} {
		if got := Module(c[0], c[1], c[2]); got != c[3] {
			t.Errorf("%s on %s %s: %q", c[0], c[1], c[2], got)
		}
	}
}
