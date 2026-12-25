// What the user made with the first build must keep sounding the same.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { pick } from './fixtures/pick.ts';
import { render } from './render.ts';
import { unpackMulti } from './sf2.ts';
import { finish, type Patch } from './sfx.ts';
import { migrate } from './song.ts';
import type { Song } from './types.ts';

const ref = JSON.parse(readFileSync(new URL('./fixtures/first-build.json', import.meta.url), 'utf8')) as { multi: string; smp: number[]; songs: { song: Song; l: number[]; r: number[] }[]; sounds: { patch: Patch; n: number; l: number[] }[] };
const off = (a: number[], b: number[]) => { assert.equal(a.length, b.length); let d = 0; a.forEach((x, i) => { d = Math.max(d, Math.abs(x - b[i]!)); }); return d; };
const bank = { samples: new Map([['smp', { sr: 22050, l: Float32Array.from(ref.smp) }]]), multis: new Map([['mul', unpackMulti(Uint8Array.from(Buffer.from(ref.multi, 'base64')).buffer)]]) };
test('songs from the first build sound the same', () => {
  for (const { song, l, r } of ref.songs) { const s = migrate(song), x = render(s, bank, { mode: { kind: 'range', from: 0, to: Math.max(...song.tracks.flatMap(t => t.clips.map(c => c.t + c.l))) }, tail: 1 }), d = Math.max(off(pick(x.l), l), off(pick(x.r!), r)); assert.ok(d <= 20, `${song.name}: off by ${d / 1e5}`); }
  console.log(`  ${ref.songs.length} songs match their reference renders`);
});
test('sounds from the first build sound the same', () => {
  for (const { patch, n, l } of ref.sounds) { const x = finish(patch, new Map()); assert.equal(x.l.length, n, patch.kind); const d = off(pick(x.l, 97), l); assert.ok(d <= 20, `${patch.kind}: off by ${d / 1e5}`); }
  console.log(`  ${ref.sounds.length} sounds match their reference renders`);
});
