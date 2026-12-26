import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SCALES } from '../web/src/presets.ts';
import { road } from './figures.ts';
import { beatOf, LANES, melody, type Beat, type Tune } from './wizard.ts';
import type { Note } from './types.ts';

const SEEDS = 200, names = Object.keys(SCALES), chordOf = (key: number, scale: number[]) => { const r = road('Chiptune', { key, scale }); return (t: number) => r[Math.floor(t / 16) % r.length]!; };
const set = (seed: number, more: Partial<Tune> = {}): Tune => { const scale = SCALES.minor!, key = seed % 12; return { seed, key, scale, len: 64, notes: 0.5, rhythm: 0.4, range: 0.5, vibe: [0.5, 0.5], chord: chordOf(key, scale), ...more }; };
const CORNER = { hook: [0, 0], leap: [1, 0], flow: [0, 1], stack: [1, 1] } as Record<string, [number, number]>;
const tops = (l: Note[]) => [...new Map([...l].sort((a, b) => a.t - b.t || a.k - b.k).map(n => [n.t, n])).values()], leaps = (l: Note[]) => tops(l).slice(1).map((n, i) => Math.abs(n.k - tops(l)[i]!.k)), mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / Math.max(1, l.length);
const same = (a: Note[], b: Note[]) => { const s = new Set(b.map(n => n.t + '/' + n.k)); return a.filter(n => s.has(n.t + '/' + n.k)).length / Math.max(1, a.length); };
const measure = { hook: (l: Note[]) => { const bar = (b: number) => new Set(l.filter(n => n.t >> 4 === b).map(n => (n.t & 15) + '/' + n.k)); let s = 0; for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) { const x = bar(a), y = bar(b), both = [...x].filter(n => y.has(n)).length; s += both / Math.max(1, x.size + y.size - both); } return s / 6; }, leap: (l: Note[]) => mean(leaps(l)), flow: (l: Note[]) => mean(leaps(l).map(x => +(x > 0 && x <= 2))), stack: (l: Note[]) => l.filter(n => l.some(m => m !== n && m.t < n.t + n.d - 0.01 && m.t + m.d > n.t + 0.01)).length / l.length };

test('notes stay in the scale and in the pattern, and the same seed gives the same tune', () => {
  for (let s = 0; s < SEEDS; s++) for (const len of [16, 32, 48, 64, 24, 128, 12, 1]) { const scale = SCALES[names[s % names.length]!]!, key = s % 12, o = set(s, { len, key, scale, vibe: [(s % 5) / 4, (s % 3) / 2], notes: (s % 7) / 6, rhythm: (s % 4) / 3, range: (s % 6) / 5, bass: s % 4 === 0, chord: s % 5 ? chordOf(key, scale) : undefined }), l = melody(o); assert.ok(l.length); assert.deepEqual(melody(o), l);
    for (const n of l) { assert.ok(scale.includes((((n.k - key) % 12) + 12) % 12), `seed ${s}: ${n.k}`); assert.ok(n.t >= 0 && n.d > 0 && n.t + n.d <= len + 1e-6, `seed ${s} of ${len}: ${n.t}+${n.d}`); assert.ok(n.v > 0 && n.v <= 1 && Number.isInteger(n.k) && n.k >= 12 && n.k < 116); } assert.equal(new Set(l.map(n => n.t + '/' + n.k)).size, l.length, 'no note twice'); }
});
test('more notes never gives fewer', () => { for (let s = 0; s < SEEDS; s++) { let was = 0; for (let x = 0; x <= 20; x++) { const n = tops(melody(set(s, { notes: x / 20, vibe: [(s % 5) / 4, (s % 3) / 2], rhythm: (s % 6) / 5 }))).length, all = melody(set(s, { notes: x / 20, vibe: [(s % 5) / 4, (s % 3) / 2], rhythm: (s % 6) / 5 })).length; assert.ok(n >= was && all >= n, `seed ${s} at ${x}: ${was} then ${n}`); was = n; } assert.ok(was >= 24, `the most is ${was}`); } });
test('each corner wins at what it is named for', () => {
  for (const what of ['hook', 'leap', 'flow', 'stack'] as const) { const r = Object.fromEntries(Object.entries(CORNER).map(([c, vibe]) => [c, mean(Array.from({ length: SEEDS }, (_, s) => measure[what](melody(set(s, { vibe })))))])); const { [what]: own, ...rest } = r; assert.ok(own! > 1.25 * Math.max(...Object.values(rest)), `${what}: ${JSON.stringify(r)}`); }
});
test('a small move of any slider keeps the tune', () => {
  for (const k of ['notes', 'rhythm', 'range', 'x', 'y'] as const) { let all = 0, worst = 1; for (let s = 0; s < SEEDS; s++) { const at = ((s * 7) % 46) / 50, go = (v: number) => melody(set(s, { ...(k === 'x' ? { vibe: [v, 0.4] } : k === 'y' ? { vibe: [0.4, v] } : { [k]: v }) })), q = same(go(at), go(at + 0.02)); all += q; worst = Math.min(worst, q); } assert.ok(all / SEEDS > 0.95, `${k}: ${all / SEEDS} on average`); assert.ok(worst >= 0.8, `${k}: ${worst} at worst`); }
});
test('it ends on a note of the chord, or at home without one', () => { for (let s = 0; s < SEEDS; s++) for (const len of [16, 32, 64]) { const o = set(s, { len, vibe: [(s % 5) / 4, (s % 3) / 2] }), n = tops(melody(o)).at(-1)!; assert.ok(o.chord!(n.t)!.pcs.includes(n.k % 12), `seed ${s}`); const m = tops(melody({ ...o, chord: undefined })).at(-1)!; assert.equal(m.k % 12, o.key); } });
test('a bass stays low', () => { for (let s = 0; s < SEEDS; s++) assert.ok(mean(melody(set(s, { bass: true })).map(n => n.k)) < 52); });

const beat = (seed: number, more: Partial<Beat> = {}): Beat => ({ seed, len: 64, busy: 0.4, off: 0.3, fills: 0, human: 0.3, vibe: [0.5, 0.5], ...more });
test('beats: each corner is what it says', () => {
  const at = (vibe: [number, number], f: (b: ReturnType<typeof beatOf>) => number) => mean(Array.from({ length: SEEDS }, (_, s) => f(beatOf(beat(s, { vibe }))))), on = (l: Note[], f: (i: number) => boolean) => l.filter(n => f(Math.round(n.t) % 16)).length;
  assert.equal(at([0, 0], b => on(b.kick, i => i % 4 === 0)), 16, 'a kick on every beat'); assert.ok(at([1, 0], b => on(b.kick, i => i % 4 !== 0)) > 1.5 * at([0, 0], b => on(b.kick, i => i % 4 !== 0)), 'broken: kicks between the beats'); assert.ok(at([0, 1], b => on(b.snare, i => i === 8)) === 4 && at([0, 1], b => on(b.snare, i => i === 4 || i === 12)) < 1, 'half time: the snare on three'); assert.ok(at([1, 1], b => b.tom.length) > 3 * Math.max(at([0, 0], b => b.tom.length), at([1, 0], b => b.tom.length), at([0, 1], b => b.tom.length)), 'tribal: toms');
});
test('beats: busier is never emptier, a small move changes little, nothing falls out of the pattern', () => {
  for (let s = 0; s < SEEDS; s++) { const vibe: [number, number] = [(s % 5) / 4, (s % 3) / 2]; let was = 0; for (let x = 0; x <= 10; x++) { const b = beatOf(beat(s, { busy: x / 10, vibe })), n = b.kick.length + b.snare.length + b.hat.length + b.open.length + b.tom.length; assert.ok(n >= was, `seed ${s}`); was = n; } for (const len of [16, 24, 5]) for (const l of LANES) for (const n of beatOf(beat(s, { len, fills: 1, human: 1, loose: true, busy: 1 }))[l]) assert.ok(n.t >= 0 && n.t < len && n.v > 0 && n.v <= 1); }
  for (const k of ['busy', 'off', 'fills', 'x', 'y']) { let worst = 1, all = 0; for (let s = 0; s < SEEDS; s++) { const at = ((s * 7) % 46) / 50, go = (v: number) => { const b = beatOf(beat(s, { human: 0, ...(k === 'x' ? { vibe: [v, 0.4] as [number, number] } : k === 'y' ? { vibe: [0.4, v] as [number, number] } : { [k]: v }) })); return LANES.flatMap((l, i) => b[l].map(n => ({ ...n, k: i }))); }, q = same(go(at), go(at + 0.02)); worst = Math.min(worst, q); all += q; } assert.ok(worst >= 0.8 && all / SEEDS > 0.95, `${k}: ${worst} at worst, ${all / SEEDS} on average`); }
});
test('beats: fills come at the end, and without loose timing every hit is on its step', () => { let more = 0; for (let s = 0; s < SEEDS; s++) { const a = beatOf(beat(s)), b = beatOf(beat(s, { fills: 1 })), early = (x: typeof a) => LANES.map(l => x[l].filter(n => n.t < 56).length).join(); assert.equal(early(a), early(b)); more += b.snare.length + b.tom.length - a.snare.length - a.tom.length; assert.ok(LANES.every(l => b[l].every(n => Number.isInteger(n.t)))); } assert.ok(more / SEEDS > 3); });
