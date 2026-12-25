// Writes engine/fixtures/ops.json: random songs, the changes several people make to them, and what the song must be afterwards.
// The Go server and the browser are both tested against it. Run it again whenever a rule in engine/ops.ts changes.
//   node tools/make-ops-fixture.ts
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { edit, edits, flat, random, start } from '../engine/fixtures/edits.ts';
import { apply, diff, withIds, type Step } from '../engine/ops.ts';
import { example } from '../engine/examples.ts';
import { newSong } from '../engine/song.ts';
import { PRESETS } from '../web/src/presets.ts';
import { STYLES, styleSong } from '../web/src/styles.ts';

const cases = [];
for (let seed = 1; seed <= 14; seed++) {
  const r = random(seed * 77); let s = start(r, 10); const song = JSON.parse(JSON.stringify(s)), then: [Step[], string][] = [];
  for (let i = 0; i < 40; i++) {
    // Three people start from the same song, so what they do clashes.
    const all = [0, 1, 2].map(() => { let x = s; for (let k = 0; k < 2; k++) x = edit(x, r, Math.floor(r() * edits)); return JSON.parse(JSON.stringify(diff(s, x))) as Step[]; });
    for (const steps of all) if (steps.length) { s = apply(s, steps); then.push([steps, createHash('sha256').update(JSON.stringify(flat(s))).digest('hex').slice(0, 16)]); }
  }
  cases.push({ song, then });
}
writeFileSync(new URL('../engine/fixtures/ops.json', import.meta.url), JSON.stringify(cases)); console.log(cases.reduce((n, c) => n + c.then.length, 0), 'changes');

// What people really do: the finished examples written into an empty song, and every ready-made sound put on a channel. The server must allow all of it.
const real = Object.keys(STYLES).slice(0, 4).map(y => { const a = withIds(newSong('Empty')); return { song: a, steps: JSON.parse(JSON.stringify(diff(a, withIds(example(y, styleSong(y, y, '', () => undefined)))))) }; });
const a = newSong('Sounds'), ch = a.channels[0]!.id; real.push({ song: a, steps: PRESETS.flatMap(g => g.items.map(i => ['set', `channels/${ch}/inst`, i.inst])) });
writeFileSync(new URL('../engine/fixtures/real.json', import.meta.url), JSON.stringify(real)); console.log(real.map(r => r.steps.length).join(' + '), 'steps of real songs');
