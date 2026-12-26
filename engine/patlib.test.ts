import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SCALES } from '../web/src/presets.ts';
import { carry, cutOut, otherKey, place, way } from './patlib.ts';
import { render } from './render.ts';
import { channel, fx, inst, migrate, newSong, pattern, ROOT } from './song.ts';
import type { Channel, Note, Song } from './types.ts';

const line = (...ks: number[]): Note[] => ks.map((k, i) => ({ t: i * 2, d: 1.5, k, v: 0.8 })), fixed = (c: Channel) => c.inst.type === 'drum', opt = { scales: SCALES, fixed };
function make(): Song {
  const s = newSong('A'); s.channels = [channel('Lead', inst('chip', { duty: 0.25 }), '#fff'), channel('Kick', inst('drum', { kind: 0 }), '#fff'), channel('Other', inst('fm'), '#fff')]; s.channels[0]!.fx = [{ ...fx('duck'), src: s.channels[1]!.id }, { ...fx('duck'), src: s.channels[2]!.id }]; s.channels[0]!.mute = true;
  s.key = 9; s.scale = 'minor'; s.patterns = [pattern('Tune', '#abc', 16, { [s.channels[0]!.id]: line(69, 72, 76, 81), [s.channels[1]!.id]: line(60, 60) }), pattern('Rest', '#abc', 16, { [s.channels[2]!.id]: line(60) })]; return s;
}

test('a pattern is cut out with the sounds it needs, and nothing else', () => {
  const s = make(), before = JSON.stringify(s), c = cutOut(s, s.patterns[0]!.id); assert.equal(JSON.stringify(s), before); assert.deepEqual(c.channels.map(x => x.name), ['Lead', 'Kick']); assert.equal(c.patterns.length, 1); assert.equal(c.channels[0]!.mute, false); assert.equal(c.key, 9);
  assert.equal(c.channels[0]!.fx[0]!.src, c.channels[1]!.id); assert.equal(c.channels[0]!.fx[1]!.src, undefined); assert.deepEqual(Object.values(migrate(structuredClone(c)).patterns[0]!.notes).flat().map(n => n.k), [69, 72, 76, 81, 60, 60]);
});
test('notes go to the matching step of another key, by the shorter way', () => {
  assert.equal(way(0, 7), -5); assert.equal(way(9, 0), 3); assert.equal(way(0, 6), 6); const a = { key: 9, scale: SCALES.minor! }, c = { key: 0, scale: SCALES.major! };
  assert.deepEqual([69, 71, 72, 74, 76, 77, 79].map(k => carry(k, a, c)), [72, 74, 76, 77, 79, 81, 83]); assert.equal(carry(69, a, { key: 9, scale: SCALES.minor! }), 69); assert.equal(carry(57, a, c), 60);
  for (const [n, to] of Object.entries(SCALES)) for (const [m, from] of Object.entries(SCALES)) if (n !== 'chromatic' && m !== 'chromatic') for (let key = 0; key < 12; key++) for (const x of from) { const k = carry(60 + x, { key: 0, scale: from }, { key, scale: to }), r = (((k - key) % 12) + 12) % 12; assert.ok(to.includes(r), `${m} to ${n}: step ${x} became ${r}`); assert.ok(Math.abs(k - 60 - x) <= 9); }
});
test('placing: into the key, drums as they are, sounds used again', () => {
  const s = make(), saved = cutOut(s, s.patterns[0]!.id), t = make(); t.key = 0; t.scale = 'major'; t.channels = structuredClone(s.channels); t.channels[0]!.name = 'Mine'; const id = place(t, saved, opt), p = t.patterns.find(x => x.id === id)!;
  assert.equal(p.name, 'Tune 2'); assert.equal(t.channels.length, 3, 'both sounds are there already'); assert.deepEqual(p.notes[t.channels[0]!.id]!.map(n => n.k), [72, 76, 79, 84]);
  const drum = t.channels.find(c => c.name === 'Kick')!; assert.deepEqual(p.notes[drum.id]!.map(n => n.k), [60, 60]);
});
test('placing: only the notes, as saved, and into an empty song', () => {
  const s = make(), saved = cutOut(s, s.patterns[0]!.id); saved.channels = [saved.channels[0]!]; const t = make(); t.key = 0; t.scale = 'major'; const n = t.channels.length, ch = t.channels[2]!.id, a = place(t, saved, { ...opt, only: ch }), b = place(t, saved, { ...opt, only: ch, asSaved: true }), get = (i: string) => t.patterns.find(x => x.id === i)!.notes[ch]!.map(x => x.k);
  assert.equal(t.channels.length, n); assert.deepEqual(get(a), [72, 76, 79, 84]); assert.deepEqual(get(b), [69, 72, 76, 81]);
  const e = newSong('B'); e.channels = [channel('X', inst('sub'), '#fff')]; place(e, cutOut(s, s.patterns[0]!.id), opt); assert.equal(e.channels.length, 3); const lead = e.channels[1]!, kick = e.channels[2]!; assert.equal(lead.fx[0]!.src, kick.id); assert.notEqual(kick.id, s.channels[1]!.id); assert.equal(e.channels.filter(c => c.mute).length, 0);
  const again = e.channels.length; place(e, cutOut(s, s.patterns[0]!.id), opt); assert.equal(e.channels.length, again, 'a second time nothing new is needed');
});
test('the key the notes say is offered only when it is clear', () => {
  assert.equal(otherKey(line(60, 64, 67), 9, 'minor'), null); const cmaj = line(60, 64, 67, 72, 71, 69, 67, 65, 64, 62, 60, 60); assert.deepEqual(otherKey(cmaj, 2, 'major'), { key: 0, scale: 'major' }); assert.equal(otherKey(cmaj, 0, 'major'), null);
});
test('a pattern with ghosts sounds like both alone, added up', () => {
  const s = newSong('G'); s.channels = [channel('A', inst('chip'), '#fff'), channel('B', inst('chip', { duty: 0.25 }), '#fff'), channel('C', inst('chip'), '#fff')]; const [a, b, c] = s.channels as [Channel, Channel, Channel]; c.mute = true; s.master.fx = []; s.swing = 0.4;
  s.patterns = [pattern('P', '#fff', 32, { [a.id]: line(60, 64, 67, 72) }), pattern('Q', '#fff', 16, { [b.id]: line(48, 55), [c.id]: line(ROOT) })]; const [p, q] = s.patterns.map(x => x.id) as [string, string], bank = { samples: new Map(), multis: new Map() }, play = (x: Song, m: { id: string; with?: string[] }) => render(x, bank, { mode: { kind: 'pattern', ...m }, track: '', tail: 1 }).l;
  const both = play(s, { id: p, with: [q, 'gone', p] }), first = play(s, { id: p }), long = structuredClone(s); long.patterns[1]!.len = 32; long.patterns[1]!.notes[b.id] = [...line(48, 55), ...line(48, 55).map(n => ({ ...n, t: n.t + 16 }))]; const second = play(long, { id: q }); // drawn twice under a pattern twice as long, so heard twice
  assert.equal(both.length, first.length); let off = 0, top = 0; for (let i = 0; i < both.length; i++) { off = Math.max(off, Math.abs(both[i]! - first[i]! - second[i]!)); top = Math.max(top, Math.abs(second[i]!)); } assert.ok(top > 0.05, 'the ghost is heard'); assert.ok(off < 1e-5, 'off by ' + off);
});
