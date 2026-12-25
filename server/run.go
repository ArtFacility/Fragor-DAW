package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"
)

var version = "dev" // set when it is built

const usage = `Fragor makes music and sound effects for games, alone or together.

  fragor                    opens the app in a window of its own
  fragor serve              a server with accounts that is always there
  fragor relay              a meeting place for people who can't reach each other directly
  fragor password NAME      gives an account of a server a new password
  fragor version

Each of them lists its options with -h. The guides are in docs/ of the source.
`

func main() {
	args := os.Args[1:]
	cmd := ""
	if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
		cmd, args = args[0], args[1:]
	}
	_, manifest := os.Stat("experiment.yaml")
	var err error
	switch {
	case cmd == "" && (manifest == nil || len(args) > 0 && args[0] != "-h" && args[0] != "--help"):
		err = plain(args)
	case cmd == "" && len(args) == 0 || cmd == "app":
		err = app(args)
	case cmd == "serve":
		console(true)
		err = dedicated(args)
	case cmd == "relay":
		console(true)
		err = relaying(args)
	case cmd == "password":
		console(false)
		err = password(args)
	case cmd == "plugin-host": // Fragor starts itself like this, never a person
		hostPlugins()
	case cmd == "version":
		console(false)
		fmt.Println("Fragor", version)
	default:
		console(false)
		fmt.Print(usage)
	}
	if errors.Is(err, flag.ErrHelp) {
		return
	}
	if err != nil {
		log.Print(err)
		tellUser(err.Error())
		os.Exit(1)
	}
}

// plain is Fragor behind the login of another site: no accounts and no doors of its own.
func plain(args []string) error {
	f := flag.NewFlagSet("fragor", flag.ContinueOnError)
	addr := f.String("addr", manifestAddr("experiment.yaml"), "address to listen on")
	dir := f.String("data", "data", "folder that holds the library")
	web := f.String("web", "", "also serve the built app from this folder (for trying it out)")
	if err := f.Parse(args); err != nil {
		return err
	}
	s, err := openStore(*dir)
	if err != nil {
		return err
	}
	hub := newHub(s)
	h := handlerWith(s, hub)
	if *web != "" {
		h = safely(together(h, *web))
	}
	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		return err
	}
	log.Printf("Fragor on http://%s, %d items", ln.Addr(), len(s.items))
	return serveUntil(untilStopped(), ln, h, "", "", func() { hub.closeAll("The server is restarting.") })
}

func untilStopped() context.Context {
	ctx, _ := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	return ctx
}

// serveUntil serves until ctx is done, then ends the sessions, saved, and stops.
func serveUntil(ctx context.Context, ln net.Listener, h http.Handler, cert, key string, last func()) error {
	srv := &http.Server{Handler: h, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute, MaxHeaderBytes: 32 << 10}
	fails := make(chan error, 1)
	go func() {
		if cert != "" {
			fails <- srv.ServeTLS(ln, cert, key)
		} else {
			fails <- srv.Serve(ln)
		}
	}()
	select {
	case err := <-fails:
		return err
	case <-ctx.Done():
	}
	last()
	time.Sleep(150 * time.Millisecond) // the goodbyes go out
	c, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_ = srv.Shutdown(c)
	return nil
}

// home is where the app and servers keep their library when nobody says otherwise.
func home() string {
	if runtime.GOOS == "windows" {
		if d := os.Getenv("LOCALAPPDATA"); d != "" {
			return filepath.Join(d, "Fragor")
		}
	}
	if d := os.Getenv("XDG_DATA_HOME"); d != "" {
		return filepath.Join(d, "fragor")
	}
	d, err := os.UserHomeDir()
	if err != nil {
		return "fragor-data"
	}
	return filepath.Join(d, ".local", "share", "fragor")
}

func dedicated(args []string) error {
	f := flag.NewFlagSet("fragor serve", flag.ContinueOnError)
	addr := f.String("addr", ":8108", "address to listen on")
	dir := f.String("data", "fragor-server", "folder that holds the library and the accounts")
	web := f.String("web", "", "serve the pages from this folder instead of the ones built in")
	cert, key := f.String("cert", "", "TLS certificate (PEM)"), f.String("key", "", "its key (PEM)")
	proxy := f.Bool("proxy", false, "behind a reverse proxy that sets X-Forwarded-For and X-Forwarded-Proto")
	if err := f.Parse(args); err != nil {
		return err
	}
	s, err := openStore(*dir)
	if err != nil {
		return err
	}
	acc, err := openAccounts(s)
	if err != nil {
		return fmt.Errorf("accounts: %w", err)
	}
	hub := newHub(s)
	acc.secure, acc.proxy, acc.onOff = *cert != "", *proxy, hub.drop
	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		return err
	}
	log.Printf("Fragor server on %s, %d items, library in %s", ln.Addr(), len(s.items), *dir)
	if *cert == "" && !*proxy && !isLoopback(ln.Addr().String()) {
		log.Print("Without -cert, or -proxy behind a server that has one, passwords travel unencrypted and browsers play no sound except on this computer.")
	}
	if acc.setup != "" {
		log.Printf("Open the page to make the first account. The setup code is %s", acc.setup)
	}
	h := (&site{store: s, hub: hub, acc: acc, mode: "server"}).handler()
	return serveUntil(untilStopped(), ln, safely(together(h, *web)), *cert, *key, func() { hub.closeAll("The server is restarting.") })
}

func isLoopback(addr string) bool {
	h, _, _ := net.SplitHostPort(addr)
	ip := net.ParseIP(h)
	return ip != nil && ip.IsLoopback()
}

func password(args []string) error {
	f := flag.NewFlagSet("fragor password", flag.ContinueOnError)
	dir := f.String("data", "fragor-server", "folder that holds the library and the accounts")
	if err := f.Parse(args); err != nil {
		return err
	}
	if f.NArg() != 1 {
		return errors.New("which account? fragor password -data FOLDER NAME")
	}
	p, err := resetPassword(*dir, f.Arg(0))
	if err != nil {
		return err
	}
	fmt.Printf("The new password of %s is %s\n", f.Arg(0), p)
	return nil
}

func relaying(args []string) error {
	f := flag.NewFlagSet("fragor relay", flag.ContinueOnError)
	addr := f.String("addr", ":8109", "address to listen on")
	web := f.String("web", "", "serve the pages from this folder instead of the ones built in")
	cert, key := f.String("cert", "", "TLS certificate (PEM)"), f.String("key", "", "its key (PEM)")
	proxy := f.Bool("proxy", false, "behind a reverse proxy that sets X-Forwarded-For")
	most := f.Int("max", 100, "sessions at once")
	each := f.Int("max-per-host", 4, "sessions at once from one address")
	if err := f.Parse(args); err != nil {
		return err
	}
	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		return err
	}
	pass := os.Getenv("FRAGOR_RELAY_PASSWORD")
	r := newRelay(relayOptions{*most, *each, pass, *proxy})
	log.Printf("Fragor relay on %s, up to %d sessions", ln.Addr(), *most)
	if pass == "" {
		log.Print("Anybody who finds this relay may host over it. Set FRAGOR_RELAY_PASSWORD to keep it to people you know.")
	}
	ctx := untilStopped()
	go r.watch(ctx)
	return serveUntil(ctx, ln, r.handler(*web), *cert, *key, func() {})
}

func (r *relay) handler(web string) http.Handler {
	m := http.NewServeMux()
	r.routes(m)
	m.HandleFunc("GET /api/about", func(w http.ResponseWriter, q *http.Request) {
		reply(w, 200, msg{"mode": "relay", "version": version})
	})
	m.HandleFunc("/api/", http.NotFound)
	m.Handle("/", pages(web))
	return safely(m)
}
