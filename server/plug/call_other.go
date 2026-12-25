//go:build !windows

package plug

import (
	"errors"
	"os"
	"syscall"

	"github.com/ebitengine/purego"
)

func thread() int { return syscall.Gettid() }

func load(file string) (func(string) uintptr, error) {
	h, err := purego.Dlopen(file, purego.RTLD_NOW|purego.RTLD_LOCAL)
	if err != nil {
		return nil, err
	}
	return func(name string) uintptr {
		a, err := purego.Dlsym(h, name)
		if err != nil {
			return 0
		}
		return a
	}, nil
}

func call(fn uintptr, args ...uintptr) uintptr { r, _, _ := purego.SyscallN(fn, args...); return r }

func callback(f any) uintptr { return purego.NewCallback(f) }

func callActivate(fn, p uintptr, rate float64, least, most uint32) bool {
	var f func(uintptr, float64, uint32, uint32) bool
	purego.RegisterFunc(&f, fn)
	return f(p, rate, least, most)
}

func callText(fn, p uintptr, id uint32, v float64, buf uintptr, n uint32) bool {
	var f func(uintptr, uint32, float64, uintptr, uint32) bool
	purego.RegisterFunc(&f, fn)
	return f(p, id, v, buf, n)
}

func callScale(fn, p uintptr, s float64) bool {
	var f func(uintptr, float64) bool
	purego.RegisterFunc(&f, fn)
	return f(p, s)
}

// ownOutput keeps the way back to Fragor to ourselves: what a plugin prints goes to the log instead.
func ownOutput() *os.File {
	n, err := syscall.Dup(1)
	if err != nil {
		return os.Stdout
	}
	syscall.CloseOnExec(n)
	_ = syscall.Dup3(2, 1, 0)
	return os.NewFile(uintptr(n), "out")
}

func callGet(fn, p uintptr, id uint32) float64 {
	var f func(uintptr, uint32) float64
	purego.RegisterFunc(&f, fn)
	return f(p, id)
}

func callSet(fn, p uintptr, id uint32, v float64) {
	var f func(uintptr, uint32, float64) int32
	purego.RegisterFunc(&f, fn)
	f(p, id, v)
}

func callString(fn, p uintptr, id uint32, v float64, buf uintptr) int32 {
	var f func(uintptr, uint32, float64, uintptr) int32
	purego.RegisterFunc(&f, fn)
	return f(p, id, v, buf)
}

func callFloat32(fn, p uintptr, v float32) {
	var f func(uintptr, float32) int32
	purego.RegisterFunc(&f, fn)
	f(p, v)
}

const interfaces = false // the bytes of ids are in reading order

// loadVst gives the factory function of a VST3 module.
func loadVst(file string) (uintptr, error) {
	h, err := purego.Dlopen(file, purego.RTLD_NOW|purego.RTLD_LOCAL)
	if err != nil {
		return 0, err
	}
	if f, err := purego.Dlsym(h, "ModuleEntry"); err == nil && !yes(call(f, h)) {
		return 0, errors.New("it refuses to start")
	}
	f, _ := purego.Dlsym(h, "GetPluginFactory")
	return f, nil
}

func addPoint() uintptr {
	return callback(func(_, _ uintptr, _ float64, index uintptr) uintptr {
		if index != 0 {
			*at[int32](index) = 0
		}
		return 0
	})
}
