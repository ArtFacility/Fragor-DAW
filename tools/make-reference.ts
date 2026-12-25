// Made once, with the first build's engine: songs and sounds as they were saved then, and what they sounded like.
// engine/reference.test.ts checks that later engines still play them the same. Do not run it again.
//   node tools/make-reference.ts
import { writeFileSync } from 'node:fs';
import { render } from '../engine/render.ts';
import { packMulti, unpackMulti } from '../engine/sf2.ts';
import { finish, KINDS, roll, vary } from '../engine/sfx.ts';
import { channel, fx, newSong, pattern } from '../engine/song.ts';
import { FX } from '../engine/defs.ts';
import { PRESETS } from '../web/src/presets.ts';
import { STYLES, styleSong } from '../web/src/styles.ts';
import type { FxType, Multi, Song } from '../engine/types.ts';
import { pick } from '../engine/fixtures/pick.ts';

const wave = (n: number, f: number) => Float32Array.from({ length: n }, (_, i) => Math.sin(2 * Math.PI * f * i / 22050) * Math.exp(-i / n));
const m: Multi = { name: 'Ref', samples: [{ sr: 22050, l: wave(3000, 440) }], zones: [{ kl: 0, kh: 127, vl: 0, vh: 127, root: 69, tune: 0, scale: 1, gain: 1, pan: 0.2, s: 0, ls: 1000, le: 2800, loop: 1, a: 0.002, h: 0.01, d: 0.3, su: 0.5, r: 0.2, cut: 9000, res: 0.1 }] };
const packed = packMulti(m).slice(), bank = { samples: new Map([['smp', { sr: 22050, l: wave(3000, 330) }]]), multis: new Map([['mul', unpackMulti(packed.buffer as ArrayBuffer)]]) };
const songs: Song[] = [];
for (const y of Object.keys(STYLES)) {
  const s = styleSong(y, y, '', () => undefined); s.patterns = [pattern('A', '#fff', 32), pattern('B', '#fff', 16)];
  s.channels.forEach((c, i) => { const n = (len: number, by: number) => Array.from({ length: Math.floor(len / by) }, (_, j) => ({ t: j * by + (i % 3 ? 0 : 0.25), d: by * 0.9, k: 48 + (i * 7 + j * 5) % 25, v: 0.5 + ((i + j) % 4) / 8, ...(j % 7 === 6 ? { s: true } : {}) })); s.patterns[0]!.notes[c.id] = n(32, 2 + i % 3); if (i % 2) s.patterns[1]!.notes[c.id] = n(16, 1 + i % 4); });
  s.tracks[0]!.clips = [{ id: 'a', p: s.patterns[0]!.id, t: 0, l: 32, o: 0 }]; s.tracks[1]!.clips = [{ id: 'b', p: s.patterns[1]!.id, t: 16, l: 24, o: 4 }]; s.tracks[1]!.sends = [0.3, 0.4]; s.swing = 0.3; songs.push(s);
}
const all = PRESETS.flatMap(g => g.items);
for (let i = 0; i < all.length; i += 9) { const s = newSong('Presets ' + i); s.channels = all.slice(i, i + 9).map((p, j) => channel(p.name, structuredClone(p.inst), '#fff', 0.7, 'c' + j)); s.patterns = [pattern('P', '#fff', 72, Object.fromEntries(s.channels.map((c, j) => [c.id, [{ t: j * 8, d: 4, k: 57, v: 0.9 }, { t: j * 8 + 4, d: 3, k: 64, v: 0.6 }]])))]; s.tracks[0]!.clips = [{ id: 'a', p: s.patterns[0]!.id, t: 0, l: 72, o: 0 }]; songs.push(s); }
{ const s = newSong('Every effect'); s.channels = [channel('Smp', { type: 'sample', p: { root: 60, tune: 0, start: 0, end: 1, loop: 2, rev: 0, cut: 20000, a: 0.001, d: 1, s: 1, r: 0.05 }, sample: 'smp' }, '#fff', 0.8, 'a'), channel('Mul', { type: 'multi', p: { cut: 20000, a: 0, r: 0, vib: 0.2, tune: 0 }, sample: 'mul' }, '#fff', 0.8, 'b')]; s.channels[0]!.fx = [fx('chorus'), fx('eq', { low: 4, high: -3 })];
  const ns = [{ t: 0, d: 3, k: 60, v: 0.9 }, { t: 6, d: 6, k: 67, v: 0.7 }]; s.patterns = [pattern('P', '#fff', 16, { a: ns, b: ns })]; s.tracks = (Object.keys(FX) as FxType[]).map((t, i) => ({ ...newSong('x').tracks[0]!, id: 't' + i, fx: [fx(t)], clips: [{ id: 'k' + i, p: s.patterns[0]!.id, t: i * 16, l: 16, o: 0 }] })); s.autos = [{ id: 'q', target: 'tr/t1/vol', t: 0, l: 48, pts: [{ x: 0, y: 0.3, c: 0.4 }, { x: 48, y: 0.8, c: 0 }] }]; songs.push(s); }
const plain = songs.map(s => JSON.parse(JSON.stringify(s)) as Song), sounds = Object.keys(KINDS).flatMap(k => [1, 2].flatMap(n => { const p = roll(k, n); return [p, vary(p, 2)]; }));
writeFileSync(new URL('../engine/fixtures/first-build.json', import.meta.url), JSON.stringify({
  multi: Buffer.from(packed).toString('base64'), smp: [...bank.samples.get('smp')!.l].map(x => +x.toFixed(6)),
  songs: plain.map(song => { const r = render(song, bank, { mode: { kind: 'range', from: 0, to: Math.max(...song.tracks.flatMap(t => t.clips.map(c => c.t + c.l))) }, tail: 1 }); return { song, l: pick(r.l), r: pick(r.r!) }; }),
  sounds: sounds.map(patch => ({ patch, n: finish(patch, new Map()).l.length, l: pick(finish(patch, new Map()).l, 97) })),
}));
