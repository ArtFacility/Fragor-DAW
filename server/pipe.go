package main

import (
	"context"
	"errors"
	"io"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
)

// A pipe joins two WebSockets, message for message. The relay is made of them, and so is the way from a guest's own
// Fragor to the host's.

const maxPiped = 64 << 20 // the first message to a guest holds the whole song

var pipeBuf = sync.Pool{New: func() any { b := make([]byte, 16<<10); return &b }}

// pipe runs until either side is gone, and gives the other the same reason. count, if any, adds up the bytes.
func pipe(ctx context.Context, a, b *websocket.Conn, count *atomic.Int64) {
	ctx, stop := context.WithCancel(ctx)
	defer stop()
	defer a.CloseNow()
	defer b.CloseNow()
	a.SetReadLimit(maxPiped)
	b.SetReadLimit(maxPiped)
	var once sync.Once
	done := make(chan struct{})
	end := func(other *websocket.Conn, err error) {
		once.Do(func() {
			code, why := websocket.StatusGoingAway, ""
			var c websocket.CloseError
			if errors.As(err, &c) && (c.Code == websocket.StatusNormalClosure || c.Code == websocket.StatusPolicyViolation || c.Code >= 3000) {
				code, why = c.Code, c.Reason
			} else if !errors.As(err, &c) {
				code = websocket.StatusBadGateway // the line was cut: whoever is left tries again
			}
			go func() { _ = other.Close(code, why); close(done) }()
		})
	}
	one := func(from, to *websocket.Conn) {
		buf := pipeBuf.Get().(*[]byte)
		defer pipeBuf.Put(buf)
		for {
			t, r, err := from.Reader(ctx)
			if err != nil {
				end(to, err)
				return
			}
			w, err := to.Writer(ctx, t)
			if err == nil {
				var n int64
				if n, err = io.CopyBuffer(writeOnly{w}, r, *buf); err == nil {
					err = w.Close()
				}
				if count != nil {
					count.Add(n)
				}
			}
			if err != nil {
				end(to, err)
				return
			}
		}
	}
	go one(a, b)
	go one(b, a)
	t := time.NewTicker(20 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-done:
			return
		case <-ctx.Done():
			return
		case <-t.C: // notices a line that went dead
			for _, c := range []*websocket.Conn{a, b} {
				go func() {
					p, cancel := context.WithTimeout(ctx, 15*time.Second)
					defer cancel()
					if c.Ping(p) != nil {
						c.CloseNow()
					}
				}()
			}
		}
	}
}

// writeOnly hides ReadFrom, which would bring its own buffer.
type writeOnly struct{ io.Writer }
