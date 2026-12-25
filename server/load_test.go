package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// TestRelayLoad measures a relay that runs as a program of its own, with real sessions whose guests all move their
// mouse and change something every other second. It takes a minute, so it only runs when asked for:
//
//	RELAY_LOAD=50 go test -run RelayLoad -v .
func TestRelayLoad(t *testing.T) {
	n := 0
	if _, err := fmt.Sscan(os.Getenv("RELAY_LOAD"), &n); err != nil {
		t.Skip("RELAY_LOAD=<sessions> measures it")
	}
	const guests, span = 7, 40 * time.Second
	exe := filepath.Join(t.TempDir(), "relay.exe")
	if b, err := exec.Command("go", "build", "-o", exe, ".").CombinedOutput(); err != nil {
		t.Fatal(string(b))
	}
	cmd := exec.Command(exe, "relay", "-addr", "127.0.0.1:8397", "-max", "1000", "-max-per-host", "1000")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer cmd.Process.Kill()
	stats := func() (s struct{ Sessions, Guests, Bytes, Memory int64 }) {
		r, err := http.Get("http://127.0.0.1:8397/relay/stats")
		if err != nil {
			return
		}
		defer r.Body.Close()
		_ = json.NewDecoder(r.Body).Decode(&s)
		return
	}
	for i := 0; i < 100; i++ {
		if r, err := http.Get("http://127.0.0.1:8397/api/about"); err == nil {
			r.Body.Close()
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	var wg sync.WaitGroup
	stop := make(chan struct{})
	var trips, slow, count, lost atomic.Int64
	join := func(token, code, key string, i int) {
		url := "ws://127.0.0.1:8397/api/live/ws?code=" + code
		ws, _, err := websocket.Dial(bg, url, nil)
		if err != nil {
			t.Error(err)
			return
		}
		ws.SetReadLimit(64 << 20)
		_ = ws.Write(bg, websocket.MessageText, mustJSON(msg{"hello": msg{"v": protocol, "token": token, "name": "G"}}))
		wg.Add(2)
		go func() {
			defer wg.Done()
			for {
				_, b, err := ws.Read(bg)
				if err != nil {
					select {
					case <-stop:
					default:
						lost.Add(1)
					}
					return
				}
				if strings.HasPrefix(string(b), `{"clock"`) {
					var m struct{ Clock []float64 }
					_ = json.Unmarshal(b, &m)
					ms := time.Now().UnixMilli() - int64(m.Clock[0])
					trips.Add(ms)
					count.Add(1)
					if ms > 100 {
						slow.Add(1)
					}
				}
			}
		}()
		go func() {
			defer wg.Done()
			defer ws.CloseNow()
			tick := time.NewTicker(50 * time.Millisecond)
			defer tick.Stop()
			k := 0
			for {
				select {
				case <-stop:
					return
				case <-tick.C:
				}
				k++
				_ = ws.Write(bg, websocket.MessageText, []byte(fmt.Sprintf(`{"at":{"r":"patterns","p":"p1","c":"c1","m":["roll",%.3f,60.512]}}`, float64((k+i*7)%64)/4)))
				if k%40 == i*5 {
					_ = ws.Write(bg, websocket.MessageText, []byte(fmt.Sprintf(`{"do":{"n":%d,"steps":[["set","bpm",%d]]}}`, k, 60+(k+i)%200)))
				}
				if k%40 == 0 {
					_ = ws.Write(bg, websocket.MessageText, mustJSON(msg{"time": time.Now().UnixMilli()}))
				}
			}
		}()
	}
	for i := range n {
		st, _ := openStore(t.TempDir())
		h := newHub(st)
		name := fmt.Sprint("Song ", i)
		it, err := st.create(Change{Kind: "song", Name: &name, Doc: json.RawMessage(fmt.Sprintf(smallSong, ""))})
		if err != nil {
			t.Fatal(err)
		}
		s, key, err := h.start(it.ID, "Host", "", (*User)(nil).sees, Options{Role: editor, May: mayAll})
		if err != nil {
			t.Fatal(err)
		}
		defer h.closeAll("")
		_ = key
		if err := h.openRelay(s, "http://127.0.0.1:8397", ""); err != nil {
			t.Fatal(err)
		}
		s.mu.Lock()
		code := tidyCode(s.door.Code)
		s.mu.Unlock()
		for g := range guests {
			join(code, code, "", g)
		}
	}
	time.Sleep(3 * time.Second)
	a, cpu0 := stats(), cpuOf(cmd.Process.Pid)
	time.Sleep(span)
	b, cpu1 := stats(), cpuOf(cmd.Process.Pid)
	close(stop)
	wg.Wait()
	bytes := float64(b.Bytes-a.Bytes) / span.Seconds()
	fmt.Printf("%d sessions, %d guests: %.1f%% of one core, %.0f MB memory, %.2f MB/s passed on (%.1f KB/s a guest), %.0f ms there and back on average, %d of %d over 100 ms, %d lost\n",
		b.Sessions, b.Guests, 100*(cpu1-cpu0).Seconds()/span.Seconds(), float64(b.Memory)/1e6, bytes/1e6, bytes/1e3/float64(b.Guests), float64(trips.Load())/float64(max(1, count.Load())), slow.Load(), count.Load(), lost.Load())
	if lost.Load() > 0 {
		t.Error("connections were lost")
	}
}
