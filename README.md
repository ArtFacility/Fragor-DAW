<p>
  <img src="icon.png" alt="Fragor" width="72">
</p>

# Fragor

Make game music and sound effects, solo or live in the same project with up to seven friends.

I'm making a game and needed a lightweight collaborative DAW I could also use in the browser — one that handles sound effects too — so now this exists. I'll keep updating it as I use it, though it isn't my main focus right now. If you run into any bugs or annoyances, feel free to drop an issue and I'll take a look!

![Playlist and game preview in Fragor](assets/screenshots/playlist-game-preview.png)

## What's in it

- **Patterns & playlist** — inspired by FL Studio, just lighter: channel rack, piano roll, automation, effects, song sections, and seamless loops.
- **Sound effect maker** — pick a starting sound (or build one in the retro step tracker), breed variations, and export a bunch of footsteps or hits that don't all sound identical.
- **Help when you're stuck** — a melody and beat wizard with a dice, ready figures, glowing suggestions, or just sing the tune in your head and it becomes notes (your voice isn't recorded, only its pitch is measured).
- **Painted sounds** — draw what it should sound like, as an instrument or a layer of a sound effect.
- **Instrument maker** — roll a random bass, bell, or pad with a click, evolve it across nine relatives, stack up to four layers, give soft and hard notes their own sound, and jam on it right away.
- **CLAP & VST3 plugins** — open your own synths inside the desktop app, tweak them in their native window, and sample them into instruments that play everywhere (even for friends who don't own the plugin).
- **Sound shelves & imports** — browse built-in drums, keys, leads, and chiptune sounds in the sidebar or full picker, or drop in your own WAV, OGG, MP3, and SoundFont (`.sf2`) files.
- **Patterns to reuse & a to-do list** — keep patterns with their instruments for any song, and write down what each project still needs.
- **Built for games** — group music and SFX by project, preview section transitions and SFX ducking right over your track, and export the whole project as a single ZIP with lengths, loop points, and tempo.
- **Live collaboration** — invite friends to the same song with live cursors and instant edits. Everyone can play back on their own, or sync up with **Listen together**.

![Patterns, channel rack, synth knobs, and piano roll](assets/screenshots/patterns-lead.png)

![Retro sound effect maker and variation generator](assets/screenshots/effects-retro.png)

Fragor is free software under the [Apache License 2.0](LICENSE) — anything you make with it is completely yours. (*Fragor* is Latin for a crash, or the noise of something breaking.)

## Getting started

It ships as a single executable for Windows and Linux. It opens in its own app window using Chrome, Edge, Brave, or Chromium on your machine, and keeps your library locally in `%LOCALAPPDATA%\Fragor` (Windows) or `~/.local/share/fragor` (Linux).

- **Windows:** run `fragor.exe` (it isn't code-signed, so SmartScreen may ask if you trust it).
- **Linux:** `chmod +x fragor-linux-amd64 && ./fragor-linux-amd64`

The app asks GitHub once a day whether there is a newer version and shows a red dot at the logo if so. It sends nothing about you, downloads nothing by itself, and can be switched off there.

### Building from source

You'll need **Node 24** and **Go 1.26** or newer:

```sh
npm ci
npm run app   # builds the binaries into build/bin/
```

## Docs & links

| Topic | File |
|---|---|
| Jamming with friends | [docs/PLAYING_TOGETHER.md](docs/PLAYING_TOGETHER.md) |
| Self-hosting a server or relay | [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md) |
| Architecture & multiplayer notes | [docs/DESIGN.md](docs/DESIGN.md), [docs/MULTIPLAYER.md](docs/MULTIPLAYER.md) |
| Contributing | [CONTRIBUTING.md](CONTRIBUTING.md) |
| Third-party licences | [THIRD_PARTY.md](THIRD_PARTY.md) |

## CLI for scripts & coding agents

`tools/fragor` (needs Node and `curl`) lets scripts or coding agents list finished sounds, pull them straight into a game repo, or drop sound requests into your library. It connects to the open desktop app automatically, or to a remote server via `FRAGOR_URL` / `FRAGOR_HOST` (over `ssh`).

```sh
tools/fragor list --project "My Game"
tools/fragor pull my-game/wet_splat audio/sfx
tools/fragor pull my-game/cellar_chase audio/music --stems
tools/fragor pack "My Game" audio                       # export everything finished in a project with pack.json
tools/fragor request --project "My Game" --max 0.5 --variations 3 "Wet splat for the tomato"
tools/fragor requests
```

Requests sit in Fragor's Library until you fill them — agents can only read and request, never edit or delete your work.
