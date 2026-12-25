# Running a relay or a server

Both are the same single file as the app. It needs no database and nothing else installed.

| | `fragor relay` | `fragor serve` |
|---|---|---|
| Is | A meeting place for people who host with the app | A Fragor that is always there, with accounts and its own library |
| Keeps | Nothing | Songs, sounds and accounts, in one folder |
| Port | 8109 | 8108 |
| Needs | 1 core, 128 MB of memory | 1 core, 512 MB, and room for the samples |

Browsers run Fragor's sound only on `https://`, so both need a certificate. The easiest way is a reverse proxy that gets one by itself, such as Caddy.

## With Caddy and systemd

Point a name at the server, open ports 80 and 443, and copy `fragor-linux-amd64` (or `-arm64`) to `/usr/local/bin/fragor`.

`/etc/caddy/Caddyfile`:

```
relay.example.org {
	reverse_proxy 127.0.0.1:8109
}
music.example.org {
	reverse_proxy 127.0.0.1:8108
}
```

`/etc/systemd/system/fragor-relay.service`:

```
[Unit]
Description=Fragor relay
After=network.target

[Service]
ExecStart=/usr/local/bin/fragor relay -addr 127.0.0.1:8109 -proxy
EnvironmentFile=-/etc/fragor-relay.env
DynamicUser=yes
MemoryMax=512M
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

`/etc/systemd/system/fragor.service`:

```
[Unit]
Description=Fragor server
After=network.target

[Service]
ExecStart=/usr/local/bin/fragor serve -addr 127.0.0.1:8108 -proxy -data /var/lib/fragor
DynamicUser=yes
StateDirectory=fragor
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

Then `systemctl daemon-reload` and `systemctl enable --now fragor-relay` (or `fragor`).

`-proxy` makes Fragor believe the proxy about where people come from. Use it only behind one, with the port closed to the outside as above. Another
proxy has to pass WebSockets on and set `X-Forwarded-For` and `X-Forwarded-Proto`. With a certificate of your own and no proxy: `-cert FILE -key FILE`.

## The relay

- **Who may host.** Without a password, anybody who finds it. Put `FRAGOR_RELAY_PASSWORD=...` into `/etc/fragor-relay.env`, readable by root only, and
  give it to the people who host. Guests only need the code.
- **Limits.** `-max 100` sessions at once, `-max-per-host 4` from one address. Wrong codes are slowed down.
- **Load.** 50 full sessions with 350 busy guests took 70 % of one laptop core, 83 MB of memory and 31 Mbit/s each way. An hour of one full session is
  at most about 0.27 GB in and out, plus the samples of the song once for each guest. More in `docs/MULTIPLAYER.md`, section 7.
- **What you can see.** Connections are encrypted up to the relay, not through it. It writes no songs or chat down, but whoever runs it could read
  them. Tell your friends, or let them connect directly.
- `curl http://127.0.0.1:8109/relay/stats`, on the server itself, shows how many sessions and guests there are.
- A restart interrupts sessions for a few seconds. Hosts and guests come back by themselves, with the same code.

## The server with accounts

1. The first start writes a setup code to the log: `journalctl -u fragor`.
2. Open the page, type the code and make the first account. It looks after the server.
3. Its owner makes accounts for others under the name at the top right, **People on this server**.

Projects are private. Their owner shares one with **Share** in the project menu, to look at or to change. With "People without an account may
join a session with an invite" off, only accounts get in.

- **A forgotten password:** stop the server, run `fragor password -data /var/lib/fragor NAME`, which prints a new one, and start it again.
- **Backups:** copy the data folder. Files are replaced whole, so a copy made while the server runs is sound; stop it if you want all of it from the same
  moment. The folder holds password hashes: keep copies private.
- **Updates:** replace the file and restart. Sessions end, and the songs are saved first.
- `tools/fragor` does not work with such a server: it has no login for scripts.

## Behind a login you already have

`fragor -addr 127.0.0.1:8105 -data FOLDER -web build/web` has no accounts at all. Put it only behind a site that asks for a login, and pass on `/api/`
and the pages, never `/agent/`.

## Ports

| Port | For | Open it to the outside? |
|---|---|---|
| 8106 | The app's own window | Never; it listens on the computer itself only |
| 8107 | Guests who come directly to a host, TLS | Only for friends outside your network |
| 8108 | `fragor serve` | Through a proxy, or with `-cert` |
| 8109 | `fragor relay` | Through a proxy, or with `-cert` |
