# Making music together: design

Started 2026-12-25. Up to eight people work on one song at the same time, each hearing their own playback. This file holds what was decided, how it
works, and a check per stage. A box is ticked only when the named test passes.

## 1. Decisions

Made by the owner on 2026-12-25:

| Question | Decision |
|---|---|
| For whom | People who make games. Serious producers perhaps later. VST plug-ins and macOS are out of scope |
| Size of a session | Up to 8 people |
| Accounts | Only on dedicated servers. Everywhere else a name, a colour and an invite are enough |
| Roles | Host, editor, listener. Listeners can chat and react. The host has a few simple switches per person, such as "may change instruments" |
| What is shared | Only the song the host opens, with the sounds it uses. Projects get a proper picker first |
| The host leaves | The session ends. Guests may keep a copy if the host allows it |
| Relay | Small and self-hosted. Its load is measured before anyone decides where one runs |
| Playback | Everyone plays for themselves, with "Listen together" for when all want to hear the same thing |
| Extras | Chat, floating reactions, reactions pinned to a bar, a coloured symbol on the tab each person is in |
| Licence and name | Apache 2.0, and it stays Fragor |

Made while designing, two of them after asking several other language models for their opinion:

| Question | Decision | Why |
|---|---|---|
| Yjs or our own change log | Our own: the server puts every change in one order | The server has to understand, check and permit every change anyway. Yjs would not remove that work, and refusing a merged change is hard there. The others agreed |
| Library of a dedicated server | One library for the whole server. An account sees only the projects it was given | It is the game server idea: the place stays when people leave. Opinions were split; the objection (one person can ruin things) is met by private-by-default projects and by song versions that can be brought back |
| How a guest's browser reaches a host | Through the guest's own Fragor, never directly | Browsers allow the sound engine only on HTTPS or on the same computer, so a page at `http://friend:8107` could not play a note |
| Encryption when hosting directly | TLS with a throw-away certificate whose fingerprint is in the invite | No domain or certificate authority needed, and nobody in between can read or change anything |

## 2. How it fits together

```
one computer        page ──ws── Fragor (its own library, 127.0.0.1)
hosting directly    guest's page ──ws── guest's Fragor ══TLS══ host's Fragor ──ws── host's page
through a relay     guest's page ──ws── guest's Fragor ──wss── relay ──wss── host's Fragor
                    guest's browser ───────────wss──────────── relay            (no install; the relay serves the page)
on a server         every browser ──wss── a dedicated server, or Fragor behind a site's own login
```

The session always lives in the host's Fragor server, never in a browser. The relay only passes messages on: it keeps no songs.
Everything in a session, sounds included, goes over one WebSocket per person, so all of these paths carry the same messages.

One program does all of it:

| Command | Does |
|---|---|
| `fragor` | The app: starts on this computer and opens a window |
| `fragor serve` | A dedicated server with accounts |
| `fragor relay` | A relay |
| `fragor` next to an `experiment.yaml` | Fragor behind a site that has a login of its own |

## 3. Changes and their order

**A change** is a list of small steps, each with a path made of ids: `["set","channels/a1/vol",0.5]`, `ins`, `del`, `mov`, and `new`/`trim` for the note
lists of a pattern. `engine/ops.ts` finds the steps by comparing the song before and after an edit, so nothing else in the app had to learn about
sessions. `server/ops.go` applies the same rules. `engine/fixtures/ops.json` holds random songs, changes and results that both must agree on.

**Order.** The server numbers every change and sends it to everyone, the sender included. A browser keeps the song as the server has it, plus its own
changes that were not confirmed yet, and shows the two together. All arrive at the same song because all apply the same list in the same order.

**Rules for clashes**, the same in both languages:
- Two people change different things, or different properties of one thing: both changes stay.
- Both change the same property: the later one counts.
- A change to something that was deleted does nothing.
- Deleting a pattern removes its clips. Deleting a channel removes its notes and automation. Deleting a track or an effect removes its automation.
- The last pattern, channel or track cannot be deleted.
- A clip is on one track only, and only if its pattern exists.

Notes and automation points had no ids. They get one when a song is opened or edited. It is optional and changes no sound, so `version` stays 1.

**Since 0.6** the session speaks version 2 (`protocol` in `server/live.go`), because instruments may have a soft end that an older Fragor refuses. Everybody needs 0.6.
Trials (the wizard, singing, ready figures) are ordinary changes, so the others hear them too; what goes out of a sung take is its notes, never sound. A painted instrument reaches
the others as a recording from the library, like any sample. Hearing ghosts stays with the one who switched it on, and is off while listening together.

**Undo** goes back to the song as it was before your step, with everything others did since applied to it. What you made stays if somebody else worked
on it meanwhile, and Fragor says so.

**A dropped connection.** You keep working. Fragor reconnects by itself, gets the current song, puts your unconfirmed changes on top and sends them.
Each has a number, so none counts twice.

**Saving.** During a session the server saves the song into the host's library a moment after a change, not the host's page. Before the session starts,
and every ten minutes of work after that, the previous version is kept (the last 20), and the song menu can bring one back.

**The end.** When the host ends the session or closes Fragor, it is over. A host who only lost the connection has two minutes to come back.

## 4. Who may do what

| | Listen, chat, react, pin | Change the song | Session settings |
|---|---|---|---|
| Listener | yes | no | no |
| Editor | yes | yes, within the switches | no |
| Host | yes | yes | yes |

Switches, for everyone who joins and for single people: **notes and patterns**, **arrangement** (clips, sections, tempo, key), **instruments**, **mixer
and effects**, **automation**. Fragor checks before it does something, to say why not; the server checks again, and its answer counts. A change is
accepted whole or not at all.

Guests are strangers' computers, so the server also checks every value: numbers within limits, colours that are colours, names of sensible length, no
unknown fields. Limits: 512 KB per message, 40 MB per sound, 300 MB of added sounds per session, and a cap on messages per second.

A guest can fetch only the sounds the shared song uses. Nothing else in the host's library can be listed or guessed.
"May keep a copy" hides the button and refuses the request. It can't stop somebody determined: their computer has to have the song to play it.

## 5. Seeing each other

- Each person has a colour and a symbol. The symbol sits on the tab they are in, on the pattern they have open, and next to their name.
- Cursors are sent as places in the music ("step 7, C4", "bar 12, Track 3"), not pixels, because everyone scrolls and zooms differently.
- Click a person to follow them; any click of your own lets go.
- **Listen together:** whoever joins it hears the same thing at the same moment. Play, stop and jumps count for all in it.
- **Chat**, **floating reactions** that rise from the cursor, and **pins**: a reaction with a few words on a bar of the playlist. Pins are part of the
  song, so they are still there the next day.

## 6. Stages

### Stage 1. Changes as data
- [x] Notes and automation points have ids; old songs sound the same. *`npm test` (reference, ops)*
- [x] Any edit becomes steps, and applying them gives the same song. *`engine/ops.test.ts`, random songs*
- [x] Go and TypeScript agree on every fixture. *`go test`, `TestOpsAgree`*
- [x] Many editors, any timing, one result. *`engine/ops.test.ts`, simulated clients*

### Stage 2. Projects
- [x] A picker in the top bar; songs, sounds and the library follow it; make and rename projects. *`e2e -- projects`*
- [x] Older versions of a song can be brought back. *`go test`, `e2e -- projects`*

### Stage 3. Sessions
- [x] Several people edit one song; nothing is lost. *`e2e -- together`*
- [x] Undo touches only your own steps. *`engine/ops.test.ts`, `e2e -- together`*
- [x] Reconnecting after a dropout, with work done meanwhile. *`e2e -- dropouts`*
- [x] The host leaving ends it; keeping a copy, when allowed. *`e2e -- dropouts`, `e2e -- app`*
- [x] A ninth person is refused; only the song and its sounds can be fetched. *`go test`*

### Stage 4. Roles
- [x] The server refuses what a role or switch forbids, and nonsense from anyone. *`go test`*
- [x] The interface says why something is not allowed. *`e2e -- roles`*

### Stage 5. Seeing each other
- [x] Cursors, symbols on tabs and patterns, following. *`e2e -- cursors`*
- [x] Chat, floating reactions, pins. *`e2e -- together`, `e2e -- cursors`*
- [x] Listen together starts within 50 ms for two browsers on one computer. *`e2e -- listen`*

### Stage 6. The app, servers and the relay
- [x] One file for Windows and Linux that opens a window, hosts and joins. *`e2e -- app`*
- [x] Hosting directly, encrypted, with the fingerprint checked. *`go test`*
- [x] The relay with join codes, for apps and plain browsers. *`go test`, `e2e -- app`*
- [x] A dedicated server with accounts and projects per account. *`go test`, `e2e -- accounts`*
- [x] The relay's load is measured. *section 7*

### Stage 7. Ready for the public
- [x] Apache 2.0; licences of everything shipped are listed. *`LICENSE`, `NOTICE`, `THIRD_PARTY.md`*
- [x] Guides for players and for self-hosters. *`docs/PLAYING_TOGETHER.md`, `docs/SELF_HOSTING.md`*
- [x] No private names, addresses or secrets in the files. *A script that stays private, because it holds the words it looks for*
- [x] Everything passes: check, test, vet, go test, build, e2e. *Also from a fresh public copy*

## 7. Relay load

Measured with `RELAY_LOAD=50 go test -run RelayLoad -v .` in `server/`: real sessions over a relay that runs as a program of its own, seven guests
each. This is the worst case: every guest moves the mouse without a pause and changes something every other second. The relay, the hosts and the guests
all ran on one laptop, so the times leave out the internet, and a small VPS core is slower than the one measured.

| Sessions | Guests | Processor | Memory | Traffic, in and out each | Lost connections |
|---|---|---|---|---|---|
| 1 | 7 | 2 % of one core | 12 MB | 0.08 MB/s | 0 |
| 10 | 70 | 10 % | 25 MB | 0.76 MB/s | 0 |
| 50 | 350 | 70 % | 83 MB | 3.8 MB/s (31 Mbit/s) | 0 |

- A guest costs 11 KB/s in each direction while everybody is busy. An hour of a full session is at most about 0.27 GB in and 0.27 GB out.
- Sound files come on top, once for each guest: a song with 50 MB of samples and seven guests is 350 MB each way.
- Friends making music on one or two evenings a week will hardly show on a small VPS. A public relay for strangers is mostly a question of traffic; the
  limits are `-max` (sessions at once), `-max-per-host`, and `FRAGOR_RELAY_PASSWORD`, which keeps hosting to people you gave it to.
