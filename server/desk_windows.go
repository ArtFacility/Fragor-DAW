package main

import (
	"io"
	"os"
	"syscall"
	"unsafe"
)

// The Windows build has no console window of its own, so that the app opens without one. What prints gets one here.

var (
	kernel = syscall.NewLazyDLL("kernel32.dll")
	user32 = syscall.NewLazyDLL("user32.dll")
)

func hasOutput() bool {
	h, err := syscall.GetStdHandle(syscall.STD_OUTPUT_HANDLE)
	return err == nil && h != 0 && h != syscall.InvalidHandle
}

// console makes sure that text can be read. stays: the program runs on, so it needs a window that stays open too.
func console(stays bool) {
	if hasOutput() {
		return
	}
	ok := uintptr(0)
	if !stays {
		ok, _, _ = kernel.NewProc("AttachConsole").Call(^uintptr(0)) // the one it was started from
	}
	if ok == 0 {
		ok, _, _ = kernel.NewProc("AllocConsole").Call()
	}
	if ok == 0 {
		return
	}
	if f, err := os.OpenFile("CONOUT$", os.O_RDWR, 0); err == nil {
		os.Stdout, os.Stderr = f, f
		setLog(f)
	}
}

// quietly tells where the log goes when there is nowhere to print it.
func quietly() func(string) io.Writer {
	if hasOutput() {
		return nil
	}
	return logFile
}

func tellUser(text string) {
	if hasOutput() {
		return
	}
	t, _ := syscall.UTF16PtrFromString(text)
	c, _ := syscall.UTF16PtrFromString("Fragor")
	_, _, _ = user32.NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), 0x30)
}
