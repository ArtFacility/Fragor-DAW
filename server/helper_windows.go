package main

import (
	"os"
	"os/exec"
	"syscall"
)

// helper is the program that opens plugins. On Windows that is Fragor itself, started once more.
func helper(string) (string, []string, error) {
	me, err := os.Executable()
	return me, []string{"plugin-host"}, err
}

// hidden: no console window for it.
func hidden(c *exec.Cmd) { c.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x08000000} }
