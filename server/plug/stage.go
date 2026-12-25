package plug

import (
	"sync/atomic"
	"time"
)

// stage is what an open plugin needs whatever its format: a thread that plays, and a window.
type stage struct {
	jobs        chan func()
	audioThread atomic.Int64
	win         window
	shown       bool
	wantW       atomic.Uint64 // a size the plugin asked for
	closed      atomic.Bool
	changed     atomic.Int64
}

func newStage() stage { return stage{jobs: make(chan func())} }

func (s *stage) now() (bool, int64) { return s.shown, s.changed.Load() }

// audio is the thread that plays. Plugins want it to be another one than the main thread.
func (s *stage) audio() {
	lock()
	s.audioThread.Store(int64(thread()))
	for f := range s.jobs {
		f()
	}
}

// onAudio runs f there, while pump keeps windows and timers going.
func (s *stage) onAudio(pump, f func()) {
	done := make(chan struct{})
	s.jobs <- func() { defer close(done); f() }
	tick := time.NewTicker(4 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-done:
			return
		case <-tick.C:
			pump()
		}
	}
}
