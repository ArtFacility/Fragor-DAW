package plug

import (
	"math"
	"os"
	"syscall"
)

var (
	kernel = syscall.NewLazyDLL("kernel32.dll")
	tid    = kernel.NewProc("GetCurrentThreadId")
)

func thread() int { r, _, _ := tid.Call(); return int(r) }

func load(file string) (func(string) uintptr, error) {
	// The folder of the plugin is searched for what it needs, not the current one.
	p, err := syscall.UTF16PtrFromString(file)
	if err != nil {
		return nil, err
	}
	h, _, e := kernel.NewProc("LoadLibraryExW").Call(ptr(p), 0, 0x100|0x1000)
	if h == 0 {
		return nil, e
	}
	return func(name string) uintptr {
		a, _ := syscall.GetProcAddress(syscall.Handle(h), name)
		return a
	}, nil
}

func call(fn uintptr, args ...uintptr) uintptr { r, _, _ := syscall.SyscallN(fn, args...); return r }

func callback(f any) uintptr { return syscall.NewCallback(f) }

// Doubles go in as their bits: the runtime puts the first four arguments into both kinds of registers.
func callActivate(fn, p uintptr, rate float64, least, most uint32) bool {
	return yes(call(fn, p, uintptr(math.Float64bits(rate)), uintptr(least), uintptr(most)))
}

func callText(fn, p uintptr, id uint32, v float64, buf uintptr, n uint32) bool {
	return yes(call(fn, p, uintptr(id), uintptr(math.Float64bits(v)), buf, uintptr(n)))
}

func callScale(fn, p uintptr, s float64) bool {
	return yes(call(fn, p, uintptr(math.Float64bits(s))))
}

// ownOutput keeps the way back to Fragor to ourselves: what a plugin prints goes to the log instead.
func ownOutput() *os.File {
	o := os.Stdout
	_, _, _ = kernel.NewProc("SetStdHandle").Call(uintptr(0xfffffff5), uintptr(syscall.Stderr))
	os.Stdout = os.Stderr
	return o
}

func callFloat(fn uintptr, args ...uintptr) float64 {
	_, r, _ := syscall.SyscallN(fn, args...) // the runtime puts the register for doubles there
	return math.Float64frombits(uint64(r))
}

func callGet(fn, p uintptr, id uint32) float64 { return callFloat(fn, p, uintptr(id)) }

func callSet(fn, p uintptr, id uint32, v float64) {
	call(fn, p, uintptr(id), uintptr(math.Float64bits(v)))
}

func callString(fn, p uintptr, id uint32, v float64, buf uintptr) int32 {
	return int32(call(fn, p, uintptr(id), uintptr(math.Float64bits(v)), buf))
}

func callFloat32(fn, p uintptr, v float32) { call(fn, p, uintptr(math.Float32bits(v))) }

const interfaces = true // the bytes of ids are in the order of COM

// loadVst gives the factory function of a VST3 module.
func loadVst(file string) (uintptr, error) {
	sym, err := load(file)
	if err != nil {
		return 0, err
	}
	if f := sym("InitDll"); f != 0 {
		call(f)
	}
	return sym("GetPluginFactory"), nil
}

// The double of addPoint takes a place of its own here, though it can't be read.
func addPoint() uintptr {
	return callback(func(_, _, _, index uintptr) uintptr {
		if index != 0 {
			*at[int32](index) = 0
		}
		return 0
	})
}
