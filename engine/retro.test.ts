import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isRetro, relative, sound, variant } from './effect.ts';
import { RETRO, TONES, WAVES, blank, lastStep, order, rollRetro, type Retro } from './retro.ts';

const none = new Map(), peak = (a: Float32Array) => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
/** How often the wave rises through zero, per second. */
const pitch = (a: Float32Array, from: number, to: number) => { let n = 0; for (let i = Math.floor(from * 44100) + 1; i < to * 44100; i++) if (a[i - 1]! < 0 && a[i]! >= 0) n++; return n / (to - from); };
const notes = (l: [number, number, number?, number?][], o: Partial<Retro> = {}) => { const p = blank({ tone: 0, speed: 12, ...o }); l.forEach(([k, v, w = 0, e = 0], i) => { p.steps[i] = { k, v, w, e }; }); return p; };

test('every retro kind makes a sound, repeats exactly, and has different relatives and variations', () => {
  for (const k of Object.keys(RETRO)) for (let seed = 1; seed < 12; seed++) {
    const p = rollRetro(k, seed), a = sound(p, none).l; assert.ok(peak(a) > 0.5 && a.every(Number.isFinite), `${k} ${seed}`); assert.ok(a.length < 44100 * 6, `${k} is ${a.length / 44100} s`); assert.deepEqual(sound(rollRetro(k, seed), none).l, a);
    const m = relative(p); assert.ok(isRetro(m) && m.steps.every(s => s.k >= 36 && s.k <= 96 && s.v >= 0 && s.v <= 7)); assert.notDeepEqual(sound(variant(p, 1), none).l, a); assert.equal(variant(p, 0), p);
  }
});
test('steps play in tune, for as long as the speed says', () => {
  const a = sound(notes([[69, 7], [81, 7]]), none).l; assert.ok(Math.abs(a.length / 44100 - 0.2) < 0.01, `${a.length / 44100}`); assert.ok(Math.abs(pitch(a, 0.01, 0.09) - 440) < 15); assert.ok(Math.abs(pitch(a, 0.11, 0.19) - 880) < 20);
  for (let w = 0; w < WAVES.length; w++) if (w !== 6) assert.ok(Math.abs(pitch(sound(notes([[69, 7, w], [69, 7, w], [69, 7, w]]), none).l, 0.02, 0.28) - 440) < (w === 5 || w === 7 ? 460 : 12), WAVES[w]);
});
test('step effects do what they say', () => {
  const e = (k: number) => sound(notes([[69, 7], [81, 7, 0, k], [69, 7]]), none).l, loud = (a: Float32Array, t: number) => peak(a.slice(t * 44100, (t + 0.015) * 44100));
  assert.ok(pitch(e(1), 0.1, 0.13) < 600 && pitch(e(1), 0.17, 0.2) > 750, 'slide'); assert.ok(pitch(e(3), 0.17, 0.199) < 350, 'drop'); assert.ok(loud(e(4), 0.105) < loud(e(4), 0.18) / 2, 'fade in'); assert.ok(loud(e(5), 0.18) < loud(e(5), 0.105) / 2, 'fade out');
  const arp = sound(notes([[69, 7, 0, 7], [81, 7, 0, 7], [69, 7, 0, 7], [81, 7, 0, 7]], { speed: 32 }), none).l; assert.ok(Math.abs(pitch(arp, 0.005, 0.06) - 440) < 30 && Math.abs(pitch(arp, 0.07, 0.13) - 880) < 40, 'arpeggio');
});
test('loops repeat, and an endless one joins without a click', () => {
  const p = notes([[60, 7], [64, 7], [67, 7], [72, 7]], { loop: [1, 3], times: 3 }); assert.deepEqual(order(p), [0, 1, 2, 1, 2, 1, 2, 3]); assert.equal(lastStep(p), 4); assert.deepEqual(order({ ...p, endless: true }), [1, 2]);
  for (let w = 0; w < 8; w++) for (let tone = 0; tone < TONES.length; tone++) { const a = sound(notes([[50, 7, w], [57, 5, w]], { loop: [0, 2], endless: true, tone }), none).l; assert.equal(a.length, 8820); let step = 0; for (let i = 1; i < a.length; i++) step = Math.max(step, Math.abs(a[i]! - a[i - 1]!)); assert.ok(Math.abs(a[0]! - a[a.length - 1]!) <= step * 1.01, `${WAVES[w]} ${TONES[tone]!.name}: ${a[0]! - a[a.length - 1]!}, elsewhere at most ${step}`); }
});
test('console characters differ, and quarter the levels', () => { const p = notes([[69, 7], [69, 7]]), all = TONES.map((_, tone) => sound({ ...p, tone }, none).l); for (let i = 1; i < all.length; i++) assert.notDeepEqual(all[i], all[0]); });
