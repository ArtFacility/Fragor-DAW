import assert from 'node:assert/strict';
import { test } from 'node:test';
import { breed, isRetro, newKind, partName, sound, variant } from './effect.ts';
import { loudest, overall, peakOf } from './loud.ts';
import { KINDS, ROLES, newLayer, roll, type Layer, type Patch } from './sfx.ts';
import { fx, inst } from './song.ts';
import type { Sample } from './types.ts';

const none = new Map(), tone = (hz: number, s: number, g = 1): Sample => ({ sr: 44100, l: Float32Array.from({ length: 44100 * s }, (_, i) => g * Math.sin(i * hz * Math.PI * 2 / 44100)) }), rms = (a: Float32Array, f = 0, t = a.length) => { let e = 0; for (let i = Math.floor(f); i < t; i++) e += a[i]! ** 2; return Math.sqrt(e / (t - f)); };
const pitch = (a: Float32Array, from: number, to: number) => { let n = 0; for (let i = Math.floor(from * 44100) + 1; i < to * 44100; i++) if (a[i - 1]! < 0 && a[i]! >= 0) n++; return n / (to - from); };
const one = (l: Partial<Layer>, o: Partial<Patch> = {}): Patch => ({ kind: '', seed: 5, shape: [50, 0, 50, 0, 0, 100, 0, 0], layers: [{ ...newLayer('tone', 'x', 'x'), cut: 100, ...l }], spread: 30, count: 1, ...o });

test('loudness is measured as the standard says', () => {
  assert.ok(Math.abs(overall(tone(997, 3)) + 0) < 0.5, `a full tone in both speakers is about 0 LUFS: ${overall(tone(997, 3))}`); assert.ok(Math.abs(overall(tone(997, 3, 0.1)) + 20) < 0.5); assert.ok(loudest(tone(60, 1, 0.5)) < loudest(tone(2500, 1, 0.5)) - 3, 'low tones count less');
});
test('sounds are brought to one loudness, without passing the ceiling', () => {
  for (const k of ['Splat', 'Glass', 'Jump', 'Pickup', 'Laser', 'Whoosh', 'Explosion']) { const p = newKind(false, k, 4), s = sound(p, none); assert.ok(peakOf(s) <= 0.892, k); assert.ok(Math.abs(loudest(s) - p.loud!) < 1.6, `${k}: ${loudest(s).toFixed(1)}`); }
});
test('drawn curves steer pitch, volume and brightness', () => {
  const a = sound(one({ curve: { pitch: [0.5, 0.75], vol: [1, 1] } }), none).l; assert.ok(Math.abs(pitch(a, 0.4, 0.9) / pitch(a, 0.0, 0.1) - 1.7) < 0.35, 'pitch rises'); const v = sound(one({ curve: { vol: [0, 1] } }), none).l; assert.ok(rms(v, 0, 8000) < rms(v, v.length - 9000, v.length - 1000) / 4, 'volume rises');
  const n = (c: number[]) => sound(one({ type: 'noise', cut: 50, curve: { cut: c, vol: [1, 1] } }), none).l; assert.ok(pitch(n([0, 0]), 0, 0.5) < pitch(n([1, 1]), 0, 0.5) / 2, 'brightness');
  const s = sound(one({ type: 'sample', sample: 's', curve: { pitch: [1, 1] } }), new Map([['s', tone(300, 0.4)]])).l; assert.ok(Math.abs(pitch(s, 0.01, 0.08) - 1200) < 60 && s.length < 44100 * 0.12, 'a sample speeds up');
});
test('a synth layer plays its notes with the song\'s instruments', () => {
  const p = one({ type: 'synth', inst: inst('chip', { wave: 1, s: 1 }), run: [{ t: 0, d: 2, k: 69, v: 1 }, { t: 2, d: 2, k: 81, v: 1 }], beat: 0.1 }), a = sound(p, none).l; assert.ok(Math.abs(pitch(a, 0.03, 0.17) - 440) < 20 && Math.abs(pitch(a, 0.23, 0.37) - 880) < 25, `${pitch(a, 0.03, 0.17)} ${pitch(a, 0.23, 0.37)}`);
});
test('loops join: no step at the seam, no dip in level, and tails are inside', () => {
  for (const k of Object.keys(KINDS)) { const q = roll(k, 3); if (!q.loop) continue; for (const f of [undefined, [fx('reverb', { mix: 0.6 }), fx('delay')]]) { const s = sound({ ...q, ...(f ? { fx: f } : {}), loud: -20 }, none); assert.equal(s.l.length, Math.floor(q.loop * 44100), k); let step = 0; for (let i = 1; i < s.l.length; i++) step = Math.max(step, Math.abs(s.l[i]! - s.l[i - 1]!)); assert.ok(Math.abs(s.l[0]! - s.l.at(-1)!) <= step, k + ' seam'); if (k === 'Engine') { const all = rms(s.l); for (let i = 0; i + 8820 < s.l.length; i += 8820) assert.ok(rms(s.l, i, i + 8820) > all * 0.45, k + ' dips'); } } }
});
test('a finishing chain rings out, and leaves a sound without one alone', () => {
  const p = roll('Hit', 2), a = sound(p, none), b = sound({ ...p, fx: [fx('reverb', { size: 3, mix: 0.6 })] }, none); assert.ok(b.l.length > a.l.length * 1.5 && b.r); assert.deepEqual(sound({ ...p, fx: [{ ...fx('reverb'), on: false }] }, none).l, a.l); assert.ok(sound({ ...p, fx: [fx('ring')] }, none).r === undefined, 'stays mono');
});
test('an interface set has five members with different notes', () => { const p = newKind(false, 'Interface', 3), all = Array.from({ length: p.count }, (_, i) => sound(variant(p, i), none)); assert.deepEqual(all.map((_, i) => partName(p, i)), [...ROLES]); assert.ok(loudest(all[0]!) < loudest(all[1]!) - 3, 'hovering is quieter'); assert.equal(new Set(all.map(s => s.l.length)).size, 5); });
test('children take after their parents', () => {
  for (const retro of [false, true]) for (const [x, y] of retro ? [['Coin', 'Laser'], ['Engine', 'Engine']] : [['Splat', 'Glass'], ['Magic', 'Hurt'], ['Wind', 'Rain']]) for (let i = 0; i < 9; i++) { const a = newKind(retro, x!, 1), b = newKind(retro, y!, 2), c = breed(a, i % 2 ? b : null, i + 5, 0.5), s = sound(c, none); assert.equal(isRetro(c), retro); assert.ok(s.l.every(Number.isFinite) && peakOf(s) > 0.01, `${x} ${y} ${i}`); assert.deepEqual(breed(a, i % 2 ? b : null, i + 5, 0.5), c); }
});
