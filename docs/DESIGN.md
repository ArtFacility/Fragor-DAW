# Fragor: design

First built in December 2026. Section 9 lists where the build differs from sections 3 to 6. Making music together has its own file, `docs/MULTIPLAYER.md`.

Fragor is a pattern-based music maker and sound effect designer that runs in a browser, saves to a server or to your own computer, and
lets coding agents request sounds and fetch finished ones.

## 1. Decisions

The owner's answers, 2026-12-24:

| Topic | Decision |
|---|---|
| Workflow | FL Studio light: channel rack, piano roll, playlist, mixer |
| Must have | Piano roll depth, mixer with effects, automation clips |
| Sound sources | Built-in synths, samples, SoundFonts, painted sounds. The microphone is only for turning singing into notes: the page measures pitch and loudness as the sound comes in and keeps no sound, so nothing of the voice is saved or sent |
| Style | Chiptune and retro, electronic, orchestral and acoustic. Reference: Kevin MacLeod |
| Effects | Generate and tweak, layer samples, design from scratch, batch variations |
| Structure | Five rooms: Patterns, Playlist, Effects, Instruments (added 2026-12-25), Library. The first two share one song (changed 2026-12-24 after the first test) |
| Game music | Seamless loops, stems, named sections, previewing the game's mix |
| Device | Mouse and keyboard. No phone or tablet layout |
| Agents | Download and request. They never create or change music |
| Requests | Shown inside Fragor only |
| Library | By project, with tags |
| Import | MIDI files and finished songs |
| Saving | On the server, autosave. Older versions came later |
| Look | Dark, square corners, violet |
| Stack | TypeScript and React in the browser, a Go server |
| First version | Both rooms, but basic; then deepen each |
| Name | Fragor, Latin for a crash or the noise of something breaking |
| Browser | Chrome |
| Deleted songs and sounds | Kept in a bin for 30 days |

Decided by the agent, open to change:

- **Our own engine; openDAW is a reference only.** It is AGPL (or commercial), so none of its code is copied here.
- **No `SharedArrayBuffer`.** It needs headers that a site in front of Fragor may not send. Pattern music from synths and short samples doesn't
  need it: the audio thread gets events by message and holds its samples in memory. Long audio clips would reopen this.
- **"Save a copy"** exists because there is no history: autosave would otherwise make a mistake permanent.

## 2. The rooms

### Patterns and Playlist

One song, two rooms, following a common way of working. Nothing in either needs a stop in playback:

> make a bunch of patterns -> refine each in the piano roll -> drop them on tracks -> refine, and repeat

**The room decides what Play plays:** Patterns plays the chosen pattern, Playlist the song, or a section while it loops. Changing room while playing
hands over on the next bar. Shift+Space plays the whole song from anywhere.

**Patterns**
- **Strip of patterns** across the top: name, colour, a small picture of the notes, times used. New and Duplicate sit at the end.
- **Channel rack:** the pattern's channels, each a synth, sample, SoundFont preset or saved effect, with 16 to 64 steps, volume and pan. Every pattern
  shares the same channels, as in FL Studio.
- **Channel sound**, beside the rack: every knob of the chosen channel and its own effects.
- **Piano roll**, below, taking half the window or all of it.
- **Browser** on the left, folding away: instruments, samples and audio effects on main shelves with smaller ones in them (`web/src/shelves.ts`). Click to
  hear, drag to add or swap, also while playing. The grid button opens the same shelves as one big window with pictures (`picker.tsx`): a click tries a
  sound on the chosen channel, Enter keeps it, Escape puts the old one back.

**Playlist**
- **Patterns panel** on the left, ready to click or drag onto tracks. Its second tab holds the audio effects.
- Click a track to place the chosen pattern, double-click a clip to edit its notes ("Playlist" leads back to the same spot), right-click to remove it.
  Clips are links: editing a pattern changes it everywhere, and "Make unique" splits one off.
- **Sections** along the top: a click loops one, another click plays on.
- **Tracks** have a name, colour, mute, solo, volume, pan and a chain of effects. **Automation** lanes sit below them.
- **Mixer, track effects and game preview** share a panel at the bottom that folds away.
- **Export:** whole song, one section as a seamless loop, or stems of equal length, brought to -16 LUFS unless told otherwise.

### Instruments

The Effects room, but for something to play (`engine/maker.ts`, `web/src/bench.ts`, `maker.tsx`). 23 kinds give a new random instrument with each press;
Evolve shows nine relatives; eight sliders (Brightness, Length, Dirt and so on) each move several knobs of all layers. It is heard with a short phrase, or
played on the screen, the letter keys or a MIDI keyboard. Saved ones are ordinary "My instruments".

**Layers:** an instrument may carry up to three more synths (`Instrument.more`), each with its level, pitch and side. They start and stop with the note as
one. Layers are never samples, so everything that gathers the samples of a song stays as it was. An older Fragor plays only the first sound.

**Soft and hard** (`Instrument.soft`): a second set of knobs for soft notes. `between()` in `engine/defs.ts` blends the two by how hard a note is played: frequencies and times by
ratio, the rest evenly, choices from the nearer end. Without it an instrument sounds as before, to the bit.

**Painting** (`engine/paint.ts`, `web/src/painter.tsx`): a picture of 128 moments by 168 pitches with four layers of colour: Soft, Sharp, Bubbly, Noise. As an instrument it is
rendered for every few keys into a `multi`, as plugins are, so songs, sessions and exports need nothing new; the picture stays in the library item to paint on later. A changed
picture becomes a new recording, so songs keep the sound they have. In a sound effect it is a layer (`paint`) that holds its picture and is rendered like the others.
A worker (`paint.worker.ts`) does the work, so drawing stays smooth.

**Help while writing** (all of it can be ignored or switched off)
- **Glowing suggestions** in the piano roll: after a note, the places the next one would fit best, brightest first. The note under the mouse says why
  it fits or clashes. They come from the song's key, the chords that sound and the shape of the tune: fixed rules in `engine/hints.ts`, no AI service.
- **Ready figures:** beats, basslines, chords and tunes per style, set in the song's key and on its chords. Heard first, then kept or put back.
- **What's missing?** plain remarks about the notes, only when asked for.
- **Ghosts:** other channels, and other patterns, behind the notes being written. The ghosted patterns can sound along (Shift+G), for oneself only.
- **Wizard** (W, `engine/wizard.ts`): makes a melody or a beat from a few sliders, a seed and a square whose corners are four characters that blend. Rules again, no AI service.
  It follows the chords that sound. Lines of a beat can be locked while the rest is rolled again.

**Trying things out:** ready figures, the wizard and singing write into the song as a trial (`trial()` in `web/src/store.ts`). It sounds and shows like any other notes, each new
try starts again from the song as it was, and Keep or Put back ends it as one step of undo.

**Pattern library:** a pattern can be kept as a library item with the instruments and samples it needs (`engine/patlib.ts`), and placed into another song: moved to its
key and scale unless told otherwise, on channels that are there already where the sound is the same.

**Playing by hand:** letter keys or a MIDI keyboard, recorded into the pattern as it goes round.
**Singing** (V in the piano roll): `web/src/ear.ts` opens the microphone, without the browser's filters for speech, and `engine/sing.ts` follows the pitch with YIN, 100 times a
second. The line is cut into notes by the cheapest path through keys, silence and changes that cost something, so vibrato and glides make no extra notes. The corrections always
start again from what was sung. The microphone is let go when a take ends.

**Your own instruments:** the save icon on a channel's sound puts it, with its effects, in the browser. Songs keep a copy, so a later change or deletion
never alters a song. Stars and recently used sounds sit at the top of the browser.

**Game preview:** sections change on the bar, tracks fade, and effects on keys 1 to 0 play over the music. It says when one clashes or drowns.

**Playhead:** a click or drag in either ruler puts it anywhere. Play starts from its mark and Stop returns to it.

**Icons:** tools are icons with a tooltip and shortcut; words stay where an icon would be a guess.

A seamless loop is rendered twice through and the second pass is kept, so reverb and delay tails from the end are already
sounding at the start.

### Effects

- **Two ways to work.** *Layers:* tones, noise, metal, bubbles, voices, instruments, paintings and samples on top of each other. *Retro:* 32 steps drawn on a grid,
  with eight waves, step effects and console sounds, in the manner of PICO-8.
- **Start from a kind** (26 for layers, 12 for retro): each press gives a new random one. Nudge or Mutate changes it slightly.
- **Evolve:** nine takes; pick one or two and breed the next nine. **Set aside** keeps a version to compare with, equally loud.
- **Shape:** a mood pad and a few plain sliders over the whole sound; each layer's own settings are one click deeper.
- **Finishing effects**, the same ones as in songs. **Endless** sounds loop without a gap.
- **Loudness:** new sounds are brought to -16 LUFS, so the sounds of a game sit together.
- **Variations:** 2 to 10 at once, with one slider for how different they are. Keep the ones you like.
- **Use as an instrument:** any effect becomes a channel in the Patterns room.

### Library

- Songs, effects and imported finished tracks, by project and tag, with search and instant preview.
- **Game pack:** every finished sound and song of a project in one ZIP, with a list of lengths, loops, sections and tempo for programs.
- **To-do list** (`server/todo.go`): what is still to be made, by project, with a kind, a priority and a note. Dropping a finished sound on an entry ticks it off. Requests from agents land on the same list. On a server with accounts everybody
  sees the lists of the projects they were given.
- Requests from agents: what, for which project, maximum length, number of variations. Saving a sound from a request answers it.

## 3. How it is built

```
browser    React interface ── messages ──> AudioWorklet running engine/
           Web Worker running the same engine/ for export, faster than real time
              │  /api/…  (through the site's login, if there is one)
server     Go server, files in its data folder
              │  /agent/… (only from the server itself)
agents     tools/fragor ── ssh
```

| Folder | Holds |
|---|---|
| `engine/` | Sound engine in plain TypeScript: no browser APIs, no React, so it also runs in Node for tests |
| `web/` | React interface; canvas for piano roll and playlist |
| `server/` | Go server, relay and app: one static binary |
| `server/plug/` | Opens CLAP and VST3 plugins, in a process of its own (`plugapi/`: what the two say to each other; `plughost/`: that process on Linux) |
| `tools/` | `fragor` agent script, builds, browser tests |

**Engine.** Processes 128-sample blocks: sequencer, voices, channel effects, sends, master. Live playback and export use the same
code, so an export sounds like what was heard. Randomness is seeded and stored in the project. No allocation in the audio
callback. If profiling shows a hot spot, that part alone may move to WebAssembly.

**Signal path:** channel (volume, pan, own effects) -> playlist track (effects, volume, pan) -> sends and master. Unlike FL Studio, effects
belong to the playlist track rather than a separate mixer insert, so a pattern can sound different on two tracks. The cost: a channel's own effects
run once for each track it plays on. Playing a pattern alone skips the track effects.

**Synths in the first version:** chip (pulse, triangle, noise, arpeggio), subtractive (two oscillators, filter, envelopes), two-operator
FM, and drum. **Plugins** (app only, since 2026-12-25):
a plugin is never part of the sound engine. `server/plugins.go` starts a helper process that opens it; the page has it play every few keys, and
`engine/capture.ts` turns the recordings into a `multi` instrument like one from a SoundFont, with loops and a measured release. So songs, exports, Labs and
guests need nothing new. What the plugin saves of its sound goes into the header of the `.frgi` file, to change it there later. The helper is Fragor itself on
Windows (`fragor plugin-host`); on Linux it needs the C library, so it is a second program inside the static one, unpacked beside the library. No cgo in either.
Pages name plugins by key, never by path, and only the app has the routes. Not done: playing a plugin live, its audio effects, 32-bit plugins. The two formats
share everything but `clap.go` and `vst3.go`. A VST3 plugin's id is written the same on every system, and its saved sound is that of both its halves.
**SoundFonts:** `engine/sf2.ts` unpacks each instrument into its own library item, so a song loads only what it plays.
The library has GeneralUser GS 2.0.3; its licence allows commercial music and software, though its author can't vouch for every sample's origin.

**Project format.** One JSON document with a `version` number and a migration for each change. Samples are library items that songs refer to by id.

**Saving.**
- Autosave about 2 seconds after a change, each with a revision number. A save against an old revision is refused, and Fragor offers
  to keep both, so two open tabs can't overwrite each other.
- Unsaved changes also sit in the browser (IndexedDB) until the server confirms them. When a login ends mid-song, Fragor says so, keeps the work and saves after signing in again.
- The server writes to a temporary file and renames it, so a crash can't leave half a project.

**Exports.** WAV (24-bit) and OGG Vorbis, both encoded in the browser, so the server needs no ffmpeg.
A 4-minute 24-bit WAV is about 63 MB and sites often refuse uploads over 50 MB, so files go up in chunks.

**Updates** (app only, `server/updates.go`). At start, and then at most once a day, the app asks GitHub for the latest release of the public repository. The page never talks to
GitHub, and the question carries nothing but the program's name. Versions compare as numbers; drafts, early versions and builds that aren't a release themselves never count.
Fragor downloads nothing: the button opens the release page. The notes from GitHub are shown as text only. The notes of the versions so far are in `docs/releases/` and built in.
Labs and dedicated servers never ask.

## 4. Agents

The script asks the server from the server's own computer, over SSH if need be: `ssh HOST curl http://127.0.0.1:8105/agent/…`. A site in front of
Fragor passes on `/api/` only, so `/agent/` is never exposed. A dedicated server with accounts has no agent routes at all.

```
fragor list [--project P] [--tag T] [--json]
fragor pull my-game/splat_tomato audio/sfx     all variations, .ogg unless --wav
fragor pull my-game/cellar_chase audio/music --stems
fragor request --project my-game --max 0.5 --variations 3 "Wet splat for the tomato"
fragor pack "My Game" audio                                 everything finished, with pack.json
fragor requests                                            open and answered, with the sound that answered each
```

`pull` never overwrites a changed file without `--force`, and prints each path it wrote. Request text is shown as plain text and
treated as untrusted. The agent routes can list, download and add requests; there is no route to change or delete anything.

## 5. Build order

Each stage ends committed, with its check passing.

| Stage | Builds | Done when |
|---|---|---|
| 1. Sound from the server | Skeleton, engine with one synth, Go server, deploy script, SoundFont trial | A test pattern plays in the browser, without dropouts |
| 2. Effects room, basic | Kinds, layers, sliders, variations, export | A splat is in the library as OGG |
| 3. Library and agents | Projects, tags, search, requests, `fragor` script | An agent requests a sound, the user answers, the agent pulls it |
| 4. Song room, basic | Pattern strip, rack, piano roll, playlist, browser with drag and swap, volume, pan and mute, autosave, export | A one-minute song is made without stopping playback, reopened and exported |
| 5. Full sound | Track and channel effects, mixer, automation, all synths, SoundFonts, MIDI import | An exported song uses each of them |
| 6. Game music | Sections, seamless loops, stems, game preview, finished song import | A loop repeats with no audible gap in a game |
| 7. Polish | Piano roll depth, shortcuts, presets for the three styles, performance | A 16-channel song plays without dropouts on an ordinary laptop |

Stages 1 to 4 are the first version.

**Tests.** The engine renders fixed projects in Node and compares them with stored results, and checks for silence, clipping and invalid numbers.
Server tests cover conflicts, chunked uploads, path escapes and the agent routes. Whether something sounds *good* needs somebody's ears.

## 6. Risks

- **Heavy songs may stutter.** Stage 1 measures how many voices fit before much is built on top.
- **Sound quality is taste.** Presets are the likeliest thing to need several rounds.
- **History.** At first there was none beyond "Save a copy" and the 30-day bin. Now the last 20 versions of a song are kept.
- **Song room size.** Piano roll and playlist are the largest interface work; stage 4 stays basic on purpose.

## 7. Making music together

See `docs/MULTIPLAYER.md`.

## 8. Tests

`npm test` measures the engine (tuning, clipping, repeatable renders, seamless loops, stems that add up). `go test` in `server/` covers saving,
conflicts, uploads, the bin and the agent routes. `npm run e2e` drives the built app in a windowless Chrome.

## 9. Where the build differs

- **No SQLite.** Each library item is a folder with a JSON file; the server keeps the list in memory. Fewer parts, and easy to back up.
- **Our own SoundFont reader** instead of `spessasynth_core`, so recorded instruments go through the same voices, slides and effects as the
  synths. It covers zones, loops, envelopes, the modulation envelope and vibrato, but not custom modulators or tremolo. The file's exclusive groups
  are not read; a channel's cut group does that job, and hi-hats get one by themselves.
- **`version` is still 1.** Everything the second build added to songs is optional, and `migrate()` fills in new knobs so that old songs sound the same.
  `engine/reference.test.ts` checks nine songs and 48 effects of the first build against stored renders.
- **An effect's `kind` picks its code:** reverb kind 0 is the first build's, kept for old songs. New reverbs start as a hall.
- **The sound panel starts folded** beside the channel rack, and opens with a click or when an effect is added to a channel (a new user found the knobs
  distracting).
- **Simple mode** (the switch at the end of the pattern strip, remembered by the browser) shows the patterns, one instrument and the notes. It is only a
  view: songs keep their format. A pattern's instrument is the channel it has notes on; an empty pattern remembers its channel as an empty list in
  `notes`. Drum channels count as one instrument. `partsOf` and `giveInst` in `web/src/actions.ts` hold the rules.
- **The piano roll's grid is the snap**, or the next coarser line that fits when it would be too dense. Its greys are kept close together on purpose:
  bright keys on black blur for people with astigmatism.
- **The select tool** draws a box from anywhere, also over a note, except when dragging notes that a box or click has chosen. After Ctrl+A it draws a new box.
