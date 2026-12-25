//go:build !windows

package main

import "io"

func console(bool) {}

func quietly() func(string) io.Writer { return nil }

func tellUser(string) {}
