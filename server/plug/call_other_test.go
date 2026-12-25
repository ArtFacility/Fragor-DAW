//go:build !windows

package plug

func textFunc(_, _ uintptr, _ float64, to, n uintptr) uintptr { return someText(to, n) }
