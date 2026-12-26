import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fit, follow, Follower, notesOf, tuning } from './sing.ts';

const SR = 44100, hz = (k: number) => 440 * Math.pow(2, (k - 69) / 12), dice = (s: number) => () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
interface Sing { vib?: number; noise?: number; soft?: number; glide?: number; gap?: number; off?: number; loud?: number; bright?: number }
/** A made-up voice: overtones with a mouth's shape, vibrato that starts late, breath, glides between touching notes. */
function voice(notes: [t: number, d: number, k: number][], o: Sing = {}, seed = 1): Float32Array {
  const { vib = 0.35, noise = 0.02, soft = 0.03, glide = 0.05, off = 0, loud = 0.3, bright = 1 } = o, r = dice(seed), end = Math.max(...notes.map(n => n[0] + n[1])) + 0.4, s = new Float32Array(Math.round(end * SR)); let ph = 0;
  for (let i = 0; i < s.length; i++) {
    const t = i / SR, j = notes.findIndex(n => t >= n[0] && t < n[0] + n[1]), n = notes[j]; s[i] = (r() - 0.5) * noise * loud * 2; if (!n) continue; const p = notes[j - 1], u = t - n[0], tied = p && p[0] + p[1] > n[0] - 0.005; let k = n[2] + off; if (tied && u < glide) k = p[2] + off + (n[2] - p[2]) * (0.5 + 0.5 * u / glide); const nx = notes[j + 1], left = n[0] + n[1] - t; if (nx && nx[0] < n[0] + n[1] + 0.005 && left < glide) k = n[2] + off + (nx[2] - n[2]) * (0.5 - 0.5 * left / glide);
    k += Math.sin(2 * Math.PI * 5.5 * t) * vib * Math.min(1, u / 0.25); const f = hz(k); ph += f / SR; let x = 0; for (let h = 1; h <= 12 && h * f < 5000; h++) { const w = h * f, form = 1 / (1 + ((w - 600) / 350) ** 2) + 0.5 / (1 + ((w - 1300) / 300) ** 2) + 0.12; x += Math.sin(2 * Math.PI * ph * h) * form / Math.pow(h, 0.5 / bright); }
    const same = tied && p[2] === n[2], g = Math.min(tied && !same ? 1 : Math.min(1, (same ? 0.15 : 0) + u / soft), nx && nx[2] !== n[2] && nx[0] < n[0] + n[1] + 0.005 ? 1 : Math.min(1, (nx && nx[2] === n[2] && nx[0] < n[0] + n[1] + 0.005 ? 0.15 : 0) + left / 0.04)); s[i] = s[i]! + x * loud * 0.4 * g + (r() - 0.5) * noise * loud * g * 3;
  }
  return s;
}
/** How many notes came out right: the key, the start within 50 ms, and nothing extra. */
function score(s: Float32Array, want: [number, number, number][], off = 0) { const got = notesOf(follow(s, SR)), left = [...got]; let right = 0; for (const [t, , k] of want) { const i = left.findIndex(g => Math.abs(g.t - t) <= 0.05 && Math.round(g.k) === Math.round(k + (Math.abs(off) < 0.5 ? 0 : off))); if (i >= 0) { right++; left.splice(i, 1); } } return { right, extra: left.length, got }; }
/** A random tune with rests, touching notes, repeats and jumps. */
function tune(seed: number, lo: number, hi: number, n = 14): [number, number, number][] { const r = dice(seed), l: [number, number, number][] = []; let t = 0.3, k = Math.round((lo + hi) / 2); for (let i = 0; i < n; i++) { const d = [0.16, 0.22, 0.3, 0.45, 0.7][Math.floor(r() * 5)]!; l.push([t, d, k]); t += d + (r() < 0.45 ? 0 : 0.06 + r() * 0.2); const by = Math.floor(r() * 9) - 4 + (r() < 0.1 ? 7 : 0); k = Math.min(hi, Math.max(lo, k + by)); } return l; }

test('the pitch is right from 80 to 800 Hz, in pieces of any size', () => {
  for (const f of [80, 98, 131, 220, 330, 494, 659, 800]) { const k = 69 + 12 * Math.log2(f / 440), s = voice([[0.1, 0.8, k]], { vib: 0 }), l = follow(s, SR).slice(20, 80); const worst = Math.max(...l.map(m => Math.abs(m.k - k))); assert.ok(worst < 0.12, `${f} Hz: off by ${worst.toFixed(3)}`); }
  const s = voice(tune(3, 50, 64)), a = follow(s, SR), f = new Follower(SR); for (let i = 0; i < s.length; i += 777) f.add(s.subarray(i, i + 777)); assert.equal(f.line.length, a.length); assert.ok(f.line.every((m, i) => m.k === a[i]!.k)); const other = new Follower(48000); other.add(voice([[0.1, 0.8, 60]], { vib: 0 })); assert.ok(Math.abs(other.line[40]!.k - 60 - 12 * Math.log2(48000 / 44100)) < 0.1, 'other rates');
});
test('at least 95 of 100 sung notes come out right, however they are sung', () => {
  const ways: [string, Sing][] = [['plain', {}], ['strong vibrato', { vib: 0.7 }], ['breathy', { noise: 0.16 }], ['soft starts', { soft: 0.12 }], ['long glides', { glide: 0.09 }], ['quiet', { loud: 0.02 }], ['out of tune', { off: 0.35 }], ['dull', { bright: 0.4 }]]; let right = 0, all = 0, extra = 0; const say: string[] = [];
  for (const [name, o] of ways) { let r = 0, n = 0, x = 0; for (const [i, [lo, hi]] of ([[40, 54], [48, 62], [57, 71], [66, 79]] as const).entries()) { const w = tune(i * 7 + 3, lo, hi), g = score(voice(w, o, i + 1), w); r += g.right; n += w.length; x += g.extra; } right += r; all += n; extra += x; say.push(`${name} ${r}/${n}${x ? ` and ${x} extra` : ''}`); }
  console.log(say.join(', ')); assert.ok(right / all >= 0.95 && extra / all <= 0.05, say.join(', ')); assert.ok(say.every((_, i) => i >= 0));
});
test('one long note with vibrato is one note, a slow slide ends on its target, silence and noise are none', () => {
  assert.equal(notesOf(follow(voice([[0.2, 3, 60]], { vib: 0.8 }), SR)).length, 1); const l = notesOf(follow(voice([[0.2, 0.5, 55], [0.7, 0.8, 67]], { glide: 0.12 }), SR)); assert.deepEqual(l.map(n => Math.round(n.k)), [55, 67]); assert.equal(notesOf(follow(new Float32Array(SR * 2), SR)).length, 0); assert.deepEqual(notesOf([]), []); const r = dice(5); assert.ok(notesOf(follow(new Float32Array(SR * 2).map(() => (r() - 0.5) * 0.2), SR)).length <= 1); assert.equal(notesOf(follow(new Float32Array(SR).fill(NaN), SR)).length, 0);
  assert.ok(Math.abs(tuning(follow(voice([[0.1, 1, 60]], { off: 0.3 }), SR)) - 0.3) < 0.05); const loud = notesOf(follow(voice([[0.2, 0.4, 60]]), SR))[0]!; assert.ok(loud.v > 0.8 && Math.abs(loud.d - 0.4) < 0.06);
});
test('fitting: scale, grid, triplets, shortest, octave, timing, and never two at once', () => {
  const step = 0.125, base = { step, snap: 1, shortest: 0, octave: 0, shift: 0, len: 32 }, s = [{ t: 0.02, d: 0.24, k: 60.2, v: 0.8 }, { t: 0.27, d: 0.2, k: 61.1, v: 0.6 }, { t: 0.49, d: 0.05, k: 65, v: 0.5 }, { t: 0.98, d: 0.6, k: 67, v: 0.9 }], minor = [0, 2, 3, 5, 7, 8, 10];
  assert.deepEqual(fit(s, base).map(n => [n.t, n.d, n.k]), [[0, 2, 60], [2, 2, 61], [4, 1, 65], [8, 5, 67]]); assert.deepEqual(fit(s, { ...base, key: 0, scale: minor }).map(n => n.k), [60, 62, 65, 67], 'the nearest key of the scale'); assert.equal(fit(s, { ...base, shortest: 0.5 }).length, 3); assert.deepEqual(fit(s, { ...base, octave: -1 }).map(n => n.k), [48, 49, 53, 55]); assert.equal(fit(s, { ...base, shift: 0.125 })[0]!.t, 1); assert.ok(fit(s, { ...base, snap: 4 / 3 }).every(n => Math.abs(n.t / (4 / 3) - Math.round(n.t / (4 / 3))) < 0.001)); assert.ok(Math.abs(fit(s, { ...base, snap: 0 })[0]!.t - 0.16) < 0.001);
  for (let q = 1; q < 40; q++) { const r = dice(q), l = fit(Array.from({ length: 30 }, () => ({ t: r() * 5 - 0.3, d: r() * 0.6, k: 40 + r() * 30, v: r() })), { ...base, snap: [0, 1, 2, 4, 4 / 3][q % 5]!, shift: (r() - 0.5) * 0.3 }); for (const [i, n] of l.entries()) assert.ok(n.t >= 0 && n.d > 0 && n.t + n.d <= 32.001 && (!l[i + 1] || n.t + n.d <= l[i + 1]!.t + 0.001), JSON.stringify(l)); }
});
