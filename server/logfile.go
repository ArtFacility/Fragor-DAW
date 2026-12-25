package main

import (
	"io"
	"log"
	"os"
)

func setLog(w io.Writer) { log.SetOutput(w) }

// logFile starts a new log each time, so it never grows for long.
func logFile(path string) io.Writer {
	f, err := os.Create(path)
	if err != nil {
		return io.Discard
	}
	return f
}
