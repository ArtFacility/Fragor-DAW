package main

import (
	"syscall"
	"time"
)

func cpuOf(pid int) time.Duration {
	h, err := syscall.OpenProcess(0x1000, false, uint32(pid)) // to ask about it, no more
	if err != nil {
		return 0
	}
	defer syscall.CloseHandle(h)
	var a, b, k, u syscall.Filetime
	if syscall.GetProcessTimes(h, &a, &b, &k, &u) != nil {
		return 0
	}
	n := func(f syscall.Filetime) int64 { return (int64(f.HighDateTime)<<32 | int64(f.LowDateTime)) * 100 }
	return time.Duration(n(k) + n(u))
}
