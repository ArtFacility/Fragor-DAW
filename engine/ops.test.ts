// Editing a song together: changes as steps, many people at once, undo and dropouts.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { edit, edits, flat, random, start, type Rand } from './fixtures/edits.ts';
import { apply, compact, diff, withIds, type Step } from './ops.ts';
import { refusal, soundsIn, SWITCHES, type May } from './may.ts';
import { migrate, newSong, pattern } from './song.ts';
import { knobs } from '../tools/make-knobs.ts';
import { History, Replica } from './sync.ts';
import type { Song } from './types.ts';

test('every edit becomes steps that give the same song', () => {
  for (let which = 0; which < edits; which++) for (let seed = 1; seed < 60; seed++) { const r = random(seed * 100 + which), a = start(r), b = edit(a, r, which), o = diff(a, b); assert.deepEqual(flat(apply(a, JSON.parse(JSON.stringify(o)))), flat(b), `edit ${which}, seed ${seed}: ${JSON.stringify(o)}`); }
  for (let seed = 1; seed < 1500; seed++) { const r = random(seed), a = start(r); let b = a, o: Step[] = []; for (let i = 0; i < 12; i++) { const n = edit(b, r); o.push(...diff(b, n)); b = n; } assert.deepEqual(flat(apply(a, diff(a, b))), flat(b), 'many at once, seed ' + seed); assert.deepEqual(flat(apply(a, compact(o))), flat(b), 'compacted, seed ' + seed); }
});
test('steps are small, and what did not change stays the same object', () => {
  const a = start(random(5)), b = apply(a, [['set', `channels/${a.channels[1]!.id}/vol`, 0.123]]); assert.equal(a.channels[0], b.channels[0]); assert.equal(a.patterns, b.patterns); assert.deepEqual(diff(a, b), [['set', `channels/${a.channels[1]!.id}/vol`, 0.123]]);
  assert.equal(apply(a, [['set', 'channels/nobody/vol', 1], ['del', 'patterns/nobody'], ['mov', 'tracks/nobody', ''], ['ins', 'tracks/nobody/clips', { id: 'x', p: a.patterns[0]!.id }]]), a, 'steps for things that are gone do nothing');
});
test('the rules when things go away', () => {
  const s = withIds(newSong('x')), one = s.patterns[0]!.id, ch = s.channels[0]!.id, [t1, t2] = s.tracks.map(t => t.id); const clip = { id: 'c', p: one, t: 0, l: 16, o: 0 };
  assert.equal(apply(s, [['del', 'patterns/' + one]]), s, 'the last pattern stays');
  let b = apply(s, [['ins', 'patterns', { ...pattern('2', '#fff'), id: 'two' }], ['ins', `patterns/two/notes/${ch}`, { id: 'n', t: 0, d: 1, k: 60, v: 1 }], ['ins', `tracks/${t1}/clips`, { ...clip, p: 'two' }]]); assert.equal(b.tracks[0]!.clips.length, 1); assert.equal(b.patterns[1]!.notes[ch]!.length, 1);
  b = apply(b, [['ins', `tracks/${t2}/clips`, { ...clip, p: 'two' }]]); assert.deepEqual(b.tracks.map(t => t.clips.length).slice(0, 2), [0, 1], 'a clip is on one track');
  const c = apply(b, [['del', 'patterns/two']]); assert.equal(c.tracks[1]!.clips.length, 0); assert.equal(apply(c, [['ins', `tracks/${t2}/clips`, { ...clip, p: 'two' }]]), c, 'no clip without its pattern');
  const d = apply(b, [['ins', 'autos', { id: 'a', target: `ch/${ch}/vol`, t: 0, l: 1, pts: [] }], ['del', 'channels/' + ch]]); assert.equal(d.autos.length, 0); assert.deepEqual(d.patterns[1]!.notes, {});
});
test('ids for notes: old ones stay, copies get their own', () => {
  const s = newSong('x'), c = s.channels[0]!.id, e = s.channels[1]!.id, n = { t: 0, d: 1, k: 60, v: 1 }; s.patterns[0]!.notes = { [c]: [n, { ...n, id: 'a' }], [e]: [{ ...n, id: 'a' }] }; const m = migrate(s), l = Object.values(m.patterns[0]!.notes).flat(); assert.equal(new Set(l.map(x => x.id)).size, 3); assert.equal(l[1]!.id, 'a'); assert.equal(withIds(m), m);
});
test('the songs and changes that the server is tested with', () => {
  const l = JSON.parse(readFileSync(new URL('./fixtures/ops.json', import.meta.url), 'utf8')) as { song: Song; then: [Step[], string][] }[]; for (const [i, { song, then }] of l.entries()) { let s = song; for (const [j, [steps, sum]] of then.entries()) { s = apply(s, steps); assert.equal(createHash('sha256').update(JSON.stringify(flat(s))).digest('hex').slice(0, 16), sum, `song ${i}, change ${j}: if a rule changed on purpose, run tools/make-ops-fixture.ts`); } }
});

test('the server knows the range of every knob', () => { assert.equal(readFileSync(new URL('../server/knobs.json', import.meta.url), 'utf8').replace(/\r/g, ''), knobs(), 'run tools/make-knobs.ts'); });

test('roles and switches, as the server sees them', () => {
  const f = JSON.parse(readFileSync(new URL('./fixtures/roles.json', import.meta.url), 'utf8')) as { song: Song; groups: Record<string, Step[]>; pins: [Step, boolean][] }, none: May = { notes: false, arrange: false, instruments: false, mixer: false, automation: false };
  for (const [g, l] of Object.entries(f.groups)) for (const o of l) { for (const [k] of SWITCHES) assert.equal(!refusal('editor', 'Anna', { ...none, [k]: true }, f.song, [o]), k === g, `${JSON.stringify(o)} with only ${k}`); assert.ok(refusal('listener', 'Anna', none, f.song, [o])); assert.equal(refusal('host', 'Anna', none, f.song, [o]), ''); }
  for (const [o, ok] of f.pins) assert.equal(!refusal('listener', 'Anna', none, f.song, [o]), ok, JSON.stringify(o)); assert.equal(refusal('editor', 'Anna', { ...none, notes: true }, f.song, [['set', 'patterns/p/len', 32], ['set', 'tracks/t/clips/c/l', 32]]), '');
  assert.deepEqual(soundsIn([['set', 'channels/c/inst', { type: 'sample', sample: 's1' }], ['set', 'channels/c/inst/sample', 's2'], ['set', 'pads', ['s3']], ['ins', 'channels', { id: 'q', inst: { sample: 's4' } } as any]]), ['s1', 's2', 's3', 's4']);
});

/** People with slow and uneven lines to one server. Steps travel as text, as they really do. */
class Room {
  song: Song; seq: { by: number; n: number; text: string }[] = []; people: Person[] = []; last: number[] = []; r: Rand;
  constructor(song: Song, n: number, r: Rand) { this.song = song; this.r = r; for (let i = 0; i < n; i++) { this.people.push(new Person(this, i, song)); this.last.push(0); } }
  take(by: number, n: number, text: string) { if (n <= this.last[by]!) return; this.last[by] = n; this.song = apply(this.song, JSON.parse(text)); this.seq.push({ by, n, text }); }
}
class Person {
  room: Room; id: number; song: Song; sync: Replica; undo = new History(); read = 0; up: { n: number; text: string }[] = []; online = true;
  constructor(room: Room, id: number, song: Song) { this.room = room; this.id = id; this.song = song; this.sync = new Replica(song); this.read = room.seq.length; }
  set(now: Song) { const steps = this.sync.local(this.song, now); assert.deepEqual(flat(apply(this.song, steps)), flat(now), 'the steps say all of it: ' + JSON.stringify(steps).slice(0, 900)); this.song = now; }
  edit(which?: number) { const n = edit(this.song, this.room.r, which); if (n === this.song) return; this.undo.remember(this.song); this.set(n); }
  back() { const u = this.undo.undo(this.song); if (u) this.set(u.song); } again() { const u = this.undo.redo(this.song); if (u) this.set(u.song); }
  send() { for (const b of this.sync.outgoing()) this.up.push({ n: b.n, text: JSON.stringify(b.steps) }); }
  arrive() { const m = this.up.shift(); if (m) this.room.take(this.id, m.n, m.text); }
  hear() { const m = this.room.seq[this.read]; if (!m) return; this.read++; if (m.by === this.id) this.song = this.sync.mine(m.n, this.song); else { const steps = JSON.parse(m.text) as Step[]; this.undo.foreign(steps); this.song = this.sync.foreign(steps); } }
  /** The line drops: what was on its way may or may not have arrived. */
  drop() { while (this.up.length && this.room.r() < 0.5) this.arrive(); this.up = []; this.online = false; }
  back2() { const { song, missed } = this.sync.resume(JSON.parse(JSON.stringify(this.room.song)), this.room.last[this.id]!); this.song = song; if (missed.length) this.undo.foreign(missed); this.read = this.room.seq.length; this.online = true; }
  settle() { if (!this.online) this.back2(); this.send(); while (this.up.length) this.arrive(); }
}
const party = (seed: number, n: number, turns: number, act: (p: Person, r: Rand) => void) => {
  const r = random(seed), room = new Room(start(r, 15), n, r); for (let i = 0; i < turns; i++) { const p = room.people[Math.floor(r() * n)]!, x = r(); if (x < 0.4) act(p, r); else if (!p.online) { if (x > 0.9) p.back2(); } else if (x < 0.6) p.send(); else if (x < 0.8) p.arrive(); else p.hear(); }
  for (const p of room.people) p.settle(); for (const p of room.people) while (p.read < room.seq.length) p.hear();
  for (const p of room.people) { assert.deepEqual(flat(p.song), flat(room.song), `person ${p.id}, seed ${seed}`); assert.deepEqual(flat(p.sync.base), flat(room.song), `base of ${p.id}, seed ${seed}`); assert.equal(p.sync.pending.length, 0); }
  const s = room.song, pats = new Set(s.patterns.map(p => p.id)), ids = s.tracks.flatMap(t => t.clips.map(c => c.id)); assert.ok(s.patterns.length && s.channels.length && s.tracks.length); assert.equal(new Set(ids).size, ids.length); assert.ok(s.tracks.every(t => t.clips.every(c => pats.has(c.p)))); for (const p of s.patterns) { const l = Object.entries(p.notes); assert.ok(l.every(([c]) => s.channels.some(x => x.id === c))); const n = l.flatMap(x => x[1].map(y => y.id)); assert.equal(new Set(n).size, n.length); } for (const a of s.autos) assert.ok(a.pts.every((x, i) => !i || a.pts[i - 1]!.x <= x.x)); return room;
};
test('eight people editing at once end with the same song', () => { for (let seed = 1; seed <= +(process.env.PARTIES ?? 60); seed++) party(seed, 2 + seed % 7, 500, p => p.edit()); });
test('also with undo, redo and lines that drop', () => { for (let seed = 1; seed <= +(process.env.PARTIES ?? 60); seed++) party(seed + 1000, 2 + seed % 7, 500, (p, r) => { const x = r(); if (x < 0.6) p.edit(); else if (x < 0.8) p.back(); else if (x < 0.9) p.again(); else if (p.online) p.drop(); }); });

test('undo takes back your own steps and nothing else', () => {
  const s = withIds(newSong('x')), room = new Room(s, 2, random(1)), [a, b] = room.people as [Person, Person], all = () => { for (const p of [a, b]) p.settle(); for (const p of [a, b]) while (p.read < room.seq.length) p.hear(); }, act = (p: Person, steps: Step[]) => { p.undo.remember(p.song); p.set(apply(p.song, steps)); all(); }, c0 = s.channels[0]!.id, c1 = s.channels[1]!.id, p1 = s.patterns[0]!.id;
  act(a, [['set', `channels/${c0}/vol`, 0.1]]); act(b, [['set', `channels/${c1}/vol`, 0.2]]); act(a, [['set', 'bpm', 90]]); act(b, [['set', 'bpm', 140]]);
  a.back(); all(); assert.equal(room.song.bpm, 140, 'a value somebody changed after you stays'); a.back(); all(); assert.equal(room.song.channels[0]!.vol, s.channels[0]!.vol); assert.equal(room.song.channels[1]!.vol, 0.2, 'their step stays');
  act(a, [['ins', 'patterns', { ...pattern('mine', '#fff'), id: 'mine' }]]); act(b, [['ins', `patterns/mine/notes/${c0}`, { id: 'n1', t: 0, d: 1, k: 60, v: 1 }]]); const u = a.undo.undo(a.song)!; assert.ok(u.kept); a.set(u.song); all(); assert.equal(room.song.patterns[1]!.notes[c0]!.length, 1, 'a pattern others wrote in is not taken from them');
  act(a, [['ins', `patterns/${p1}/notes/${c0}`, { id: 'n2', t: 4, d: 1, k: 60, v: 1 }]]); act(b, [['ins', `patterns/${p1}/notes/${c0}`, { id: 'n3', t: 8, d: 1, k: 60, v: 1 }]]); a.back(); all(); assert.deepEqual(room.song.patterns[0]!.notes[c0]!.map(n => n.id), ['n3']); a.again(); all(); assert.deepEqual(room.song.patterns[0]!.notes[c0]!.map(n => n.id).sort(), ['n2', 'n3']);
});
