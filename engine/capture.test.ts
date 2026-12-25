import assert from 'node:assert/strict';
import { test } from 'node:test';
import { capture, holdsOn, keysOf, loopOf, releaseOf, stereo, type Plan, type Take } from './capture.ts';
import { loudest, peakOf } from './loud.ts';
import { playMake } from './maker.ts';
import { packMulti, unpackMulti } from './sf2.ts';
import { zonesFor } from './voice.ts';
import { inst } from './song.ts';
import type { Sample } from './types.ts';

const SR = 44100, hz = (k: number) => 440 * 2 ** ((k - 69) / 12);
/** A made-up plugin: a detuned pad that holds on, or a pluck that dies away. */
const fake = (k: number, vel: number, hold: number, secs: number, pluck = false, rel = 0.3, wide = 0.003): Sample => { const n = Math.round(secs * SR), l = new Float32Array(n), r = new Float32Array(n), f = hz(k); for (let i = 0; i < n; i++) { const t = i / SR, e = (pluck ? Math.exp(-t * 5) : Math.min(1, t / 0.05)) * (t > hold ? Math.exp(-6.9 * (t - hold) / rel) : 1) * vel * 0.3; l[i] = e * (Math.sin(2 * Math.PI * f * t) + Math.sin(2 * Math.PI * f * (1 + wide) * t)); r[i] = e * (Math.sin(2 * Math.PI * f * t) + Math.sin(2 * Math.PI * f * (1 - wide) * t)); } return { sr: SR, l, r }; };
const plan: Plan = { lo: 48, hi: 72, step: 4, hold: 3, tail: 1, vels: [0.8] }, take = (p: Plan, pluck = false, wide = 0.003): Take[] => p.vels.flatMap(vel => keysOf(p).map(key => ({ key, vel, s: fake(key, vel, p.hold, p.hold + p.tail, pluck, 0.3, wide) })));
const play = (m: ReturnType<typeof capture>, phrase: string, root = 60, tail = 2) => playMake({ inst: { ...inst('multi'), sample: 'x' }, fx: [] }, phrase, { samples: new Map(), multis: new Map([['x', m]]) }, root, tail);

test('every key has exactly one recording at every strength, and survives being saved', () => {
  for (const p of [plan, { ...plan, step: 3 }, { ...plan, step: 2 }, { ...plan, step: 12 }, { ...plan, vels: [0.3, 0.6, 1] }]) { const m = unpackMulti(packMulti(capture('x', take(p), p, 0.3)).buffer as ArrayBuffer); for (let k = 0; k < 128; k++) for (let v = 1; v <= 127; v += 3) { const z = zonesFor(m, k, v / 127); assert.equal(z.length, 2, `step ${p.step}, key ${k}, vel ${v}`); assert.equal(z[0]!.root, z[1]!.root); assert.deepEqual(z.map(q => q.pan).sort(), [-1, 1]); } }
});
test('a held sound goes round without a bump, a pluck is left alone', () => {
  const m = capture('x', take(plan), plan, 0.3); assert.ok(m.zones.every(z => z.loop === 1 && z.le > z.ls + SR * 0.5)); const s = fake(60, 0.8, 3, 4), l = loopOf(s, 3); assert.ok(l.le > l.ls && holdsOn(s, 3) && !holdsOn(fake(60, 0.8, 3, 4, true), 3));
  const z = m.zones.find(q => q.root === 60)!, x = m.samples[z.s]!.l; let step = 0; for (let i = 1; i < z.ls; i++) step = Math.max(step, Math.abs(x[i]! - x[i - 1]!)); assert.ok(Math.abs(x[z.ls]! - x[z.le - 1]!) < step * 1.5, 'no click where it goes back'); // no larger than a step inside the wave
  const p = { ...plan }, q = capture('x', take(p, true), p, 0.3); assert.ok(q.zones.every(a => a.loop === 0)); assert.ok(q.samples[0]!.l.length < 4 * SR, 'its silence is cut off');
});
test('the release is measured', () => { for (const r of [0.1, 0.5, 2]) { const got = releaseOf(fake(60, 0.8, 0.5, 5, false, r, 0), 0.5); assert.ok(got > r * 0.75 && got < r * 1.35, `${r}: ${got}`); } assert.ok(releaseOf({ sr: SR, l: new Float32Array(SR) }, 0.5) < 0.1); });
test('it plays at the level of the others, in tune, and as hard as it is hit', () => {
  const m = capture('x', take(plan, false, 0.0002), plan, 0.3), a = loudest(play(m, 'One note')); assert.ok(a > -24 && a < -18, String(a)); // between two recordings: key 62 comes from 60 or 64
  const zero = (s: Sample) => { let n = 0; for (let i = 5000; i < 5000 + SR / 4; i++) if (s.l[i - 1]! < 0 && s.l[i]! >= 0) n++; return n * 4; }; assert.ok(Math.abs(zero(play(m, 'One note', 62)) - hz(62)) < 6);
  const loud = capture('x', take({ ...plan, vels: [0.4, 0.8] }), { ...plan, vels: [0.4, 0.8] }, 0.3), [z1] = zonesFor(loud, 60, 0.4), [z2] = zonesFor(loud, 60, 0.8), out = (z: typeof z1, v: number) => v * z!.gain * peakOf(loud.samples[z!.s]!); assert.ok(Math.abs(out(z2, 0.8) / out(z1, 0.4) - 2) < 0.1);
});
test('a kit keeps every key to itself; silence gives nothing', () => {
  const p: Plan = { lo: 36, hi: 47, step: 1, hold: 0.1, tail: 1, vels: [0.8], kit: true }, t = take(p, true); t[3]!.s = { sr: SR, l: new Float32Array(100) }; const m = capture('x', t, p, 0.3); assert.equal(zonesFor(m, 40, 0.8)[0]!.root, 40); assert.equal(zonesFor(m, 39, 0.8).length, 0); assert.equal(zonesFor(m, 60, 0.8).length, 0); assert.ok(m.zones.every(z => z.kl === z.kh && !z.loop));
  assert.equal(capture('x', [{ key: 60, vel: 1, s: { sr: SR, l: new Float32Array(100) } }], plan, 1).zones.length, 0); const s = stereo(Float32Array.of(1, 2, 3, 4, 5, 6), 8000, 1); assert.deepEqual([...s.l, ...s.r!], [3, 5, 4, 6]);
});
