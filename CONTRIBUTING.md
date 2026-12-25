# Changing Fragor

`engine/` is the sound engine (plain TypeScript), `web/` the React interface, `server/` the Go server, app and relay, `tools/` the scripts.
Read `docs/DESIGN.md` first, and `docs/MULTIPLAYER.md` for anything about sessions.

```
npm ci
npm run check && npm test && (cd server && go vet ./... && go test ./...)
npm run build && npm run e2e             in a windowless Chrome; one suite: npm run e2e -- playlist
npm run app -- --here                    the program for this computer, in build/bin/
```

To try a change, build and then, in `server/`, run `go run . app -data ../data -web ../build/web`. For more: `SOAK=60 npm run e2e -- soak` is a longer
session, `MONKEY=3000 SEED=7 npm run e2e -- monkey` random input, and `RELAY_LOAD=50 go test -run RelayLoad -v .` in `server/` measures the relay.

Rules:

- `engine/` uses no browser APIs, so live playing, exports and the tests run the same code. Allocate as little as possible in `Engine.process`.
- Old songs and effects must sound the same: `npm test` compares them with `engine/fixtures/first-build.json`. Never regenerate that file to make a
  test pass.
- A new knob goes into `engine/defs.ts`; `migrate()` gives older songs its default, which must leave their sound alone. After adding or changing
  ready-made sounds, run `node tools/level-presets.ts` and copy its gains into `web/src/presets.ts`.
- The rules for changes in a session exist twice, in `engine/ops.ts` and `server/ops.go`. `engine/fixtures/ops.json` keeps them equal.
- What a guest sends is a stranger's: a new field or value needs its limits in the server.
- No code from openDAW (AGPL). SoundFonts and samples must allow use in published games. After changing a dependency: `node tools/licences.mjs`.

By sending a change you agree that it is under the Apache License 2.0, like the rest.
