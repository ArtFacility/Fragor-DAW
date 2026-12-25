package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync/atomic"
	"time"
)

// The app: a library on this computer, shown in a window of Chrome or Edge without the browser around it.

const appAddr = "127.0.0.1:8106"

func app(args []string) error {
	f := flag.NewFlagSet("fragor app", flag.ContinueOnError)
	addr := f.String("addr", appAddr, "address the window talks to; keep it on this computer")
	dir := f.String("data", home(), "folder that holds the library")
	web := f.String("web", "", "serve the pages from this folder instead of the ones built in")
	f.StringVar(&directHost, "direct", "", "address for guests who come directly; empty means every network this computer is in")
	window := f.Bool("window", true, "open a window; without one, it runs until it is stopped")
	if err := f.Parse(args); err != nil {
		return err
	}
	if err := os.MkdirAll(*dir, 0o700); err != nil {
		return err
	}
	if w := quietly(); w != nil && *window {
		log.SetOutput(w(filepath.Join(*dir, "fragor.log")))
	}
	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		if *window && isFragor(*addr) { // it is running already: one more window
			_, err = openWindow("http://"+*addr+"/", *dir)
			return err
		}
		if ln, err = net.Listen("tcp", "127.0.0.1:0"); err != nil {
			return err
		}
	}
	if !isLoopback(ln.Addr().String()) {
		return errors.New("the app has no login, so it only listens on this computer. For others, use `fragor serve`")
	}
	s, err := openStore(*dir)
	if err != nil {
		return err
	}
	hub := newHub(s)
	ctx, stop := context.WithCancel(untilStopped())
	defer stop()
	var open atomic.Int32 // pages that are open
	alive := func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(200)
		_ = http.NewResponseController(w).Flush()
		open.Add(1)
		defer open.Add(-1)
		select {
		case <-r.Context().Done():
		case <-ctx.Done():
		}
	}
	h := (&site{store: s, hub: hub, settings: openSettings(*dir), mode: "app"}).handler()
	m := together(h, *web)
	m.HandleFunc("GET /api/alive", alive)
	plug := openPlugins(*dir)
	defer plug.close()
	plug.routes(m)
	url := "http://" + ln.Addr().String() + "/"
	log.Printf("Fragor on %s, %d items, library in %s", url, len(s.items), *dir)
	if *window {
		go func() {
			defer stop()
			own, err := openWindow(url, *dir)
			if err != nil {
				log.Print(err)
				tellUser("Fragor needs Chrome, Edge or another browser of that family. Install one, or open " + url)
				return
			}
			if own != nil {
				_ = own.Wait() // until the window is closed
				if open.Load() == 0 {
					return
				}
			}
			// A window of the usual browser, or one that was handed on: it is over when no page has been open for a while.
			for quiet := 0; quiet < 12; quiet++ {
				select {
				case <-ctx.Done():
					return
				case <-time.After(5 * time.Second):
				}
				if open.Load() > 0 {
					quiet = 0
				}
			}
		}()
	}
	return serveUntil(ctx, ln, onlyHere(safely(m)), "", "", func() { hub.closeAll("The host has left.") })
}

// onlyHere refuses pages of other sites that got their name to point at this computer.
func onlyHere(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host, _, err := net.SplitHostPort(r.Host)
		if err != nil {
			host = r.Host
		}
		if !slices.Contains([]string{"127.0.0.1", "localhost", "::1"}, host) {
			http.Error(w, "not from here", http.StatusForbidden)
			return
		}
		h.ServeHTTP(w, r)
	})
}

func isFragor(addr string) bool {
	c := http.Client{Timeout: 2 * time.Second}
	r, err := c.Get("http://" + addr + "/api/about")
	if err != nil {
		return false
	}
	defer r.Body.Close()
	var a struct{ Mode string }
	return json.NewDecoder(r.Body).Decode(&a) == nil && a.Mode == "app"
}

// browsers that can show a page as an app, best first.
func browsers() []string {
	if b := os.Getenv("FRAGOR_BROWSER"); b != "" {
		return []string{b}
	}
	out := []string{}
	if runtime.GOOS == "windows" {
		for _, root := range []string{os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)"), os.Getenv("LOCALAPPDATA")} {
			if root != "" {
				out = append(out, filepath.Join(root, "Google", "Chrome", "Application", "chrome.exe"), filepath.Join(root, "Microsoft", "Edge", "Application", "msedge.exe"), filepath.Join(root, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"), filepath.Join(root, "Chromium", "Application", "chrome.exe"))
			}
		}
		slices.SortStableFunc(out, func(a, b string) int { return rank(a) - rank(b) })
		return out
	}
	for _, n := range []string{"google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "microsoft-edge-stable", "brave-browser", "brave"} {
		if p, err := exec.LookPath(n); err == nil {
			out = append(out, p)
		}
	}
	return out
}

func rank(p string) int {
	return slices.Index([]string{"chrome.exe", "msedge.exe", "brave.exe"}, filepath.Base(p))
}

// openWindow gives the process of the window, or nil if it became a page in the usual browser.
func openWindow(url, dir string) (*exec.Cmd, error) {
	for _, b := range browsers() {
		if _, err := os.Stat(b); err != nil {
			continue
		}
		flags := append([]string{"--app=" + url, "--user-data-dir=" + filepath.Join(dir, "window"), "--no-first-run", "--no-default-browser-check", "--window-size=1600,950"}, strings.Fields(os.Getenv("FRAGOR_BROWSER_FLAGS"))...)
		c := exec.Command(b, flags...)
		if err := c.Start(); err == nil {
			return c, nil
		}
	}
	c := exec.Command("xdg-open", url)
	if runtime.GOOS == "windows" {
		c = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	}
	return nil, c.Run()
}
