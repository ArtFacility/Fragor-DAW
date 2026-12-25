//go:build !windows

package main

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
)

//go:embed all:helper
var helperFiles embed.FS

// helper is the program that opens plugins. On Linux it is packed inside this one and unpacked when it is needed.
func helper(dir string) (string, []string, error) {
	b, err := helperFiles.ReadFile("helper/plughost")
	if err != nil {
		return "", nil, errors.New("this Fragor was built without plugins: use `npm run app`")
	}
	sum := sha256.Sum256(b)
	to := filepath.Join(dir, "plugin-host-"+hex.EncodeToString(sum[:6]))
	if was, err := os.ReadFile(to); err == nil && sha256.Sum256(was) == sum {
		return to, nil, nil
	}
	old, _ := filepath.Glob(filepath.Join(dir, "plugin-host-*"))
	for _, f := range old {
		_ = os.Remove(f)
	}
	if err := os.WriteFile(to+".part", b, 0o700); err != nil {
		return "", nil, err
	}
	return to, nil, os.Rename(to+".part", to)
}

func hidden(*exec.Cmd) {}
