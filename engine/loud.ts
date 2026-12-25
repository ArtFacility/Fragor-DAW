// How loud something sounds, not how high its peaks are: LUFS, after ITU-R BS.1770.
import { makeFx, Shelf } from './fx.ts';
import type { Sample } from './types.ts';

/** Power of the sound as the ear weighs it, summed over hop-long blocks. */
export function weigh(s: Sample, hop: number): Float64Array {
  const n = s.l.length, o = new Float64Array(Math.max(1, Math.ceil(n / hop)));
  for (const c of s.r ? [s.l, s.r] : [s.l]) { const a = new Shelf(), b = new Shelf(); a.set(2, 1500, 4, 0.71, s.sr); b.set(3, 38, 0, 0.5, s.sr); for (let i = 0; i < n; i++) { const x = b.run(a.run(c[i]!)); o[Math.floor(i / hop)]! += x * x * (s.r ? 1 : 2); } } // mono plays from both speakers
  return o;
}
const lufs = (p: number) => (p > 1e-12 ? -0.691 + 10 * Math.log10(p) : -100);
/** The loudest fifth of a second: right for effects, most of which are shorter than the 0.4 s of the standard. */
export function loudest(s: Sample): number { const hop = Math.round(s.sr / 20), w = weigh(s, hop); let hi = 0; for (let i = 0; i < w.length; i++) hi = Math.max(hi, w[i]! + (w[i + 1] ?? 0) + (w[i + 2] ?? 0) + (w[i + 3] ?? 0)); return lufs(hi / (hop * 4)); }
/** Loudness of a whole piece, leaving out its silences, as streaming services measure it. */
export function overall(s: Sample): number {
  const hop = Math.round(s.sr / 10), w = weigh(s, hop), b: number[] = []; for (let i = 0; i + 3 < w.length; i++) b.push((w[i]! + w[i + 1]! + w[i + 2]! + w[i + 3]!) / (hop * 4)); if (!b.length) return loudest(s);
  const mean = (l: number[]) => l.reduce((a, x) => a + x, 0) / Math.max(1, l.length), a = b.filter(x => lufs(x) > -70), top = lufs(mean(a)) - 10; return lufs(mean(a.filter(x => lufs(x) > top)));
}
export const peakOf = (s: Sample) => { let m = 0; for (const c of s.r ? [s.l, s.r] : [s.l]) for (const x of c) { const a = Math.abs(x); if (a > m) m = a; } return m; };
const CEIL = 0.891;
/** Brings a sound to a loudness. Peaks that would pass -1 dB are rounded off, by 8 dB at most. */
export function match(s: Sample, target: number): Sample {
  const pk = peakOf(s); if (pk < 1e-5) return s; const g = Math.min(Math.pow(10, (target - loudest(s)) / 20), CEIL / pk * 2.5), soft = (x: number) => { const y = x * g, a = Math.abs(y); return a < 0.6 ? y : Math.sign(y) * (0.6 + (CEIL - 0.6) * Math.tanh((a - 0.6) / (CEIL - 0.6))); };
  return { sr: s.sr, l: s.l.map(soft), ...(s.r ? { r: s.r.map(soft) } : {}) };
}
/** Brings finished music to a loudness. What would pass -1 dB is held by a limiter. again: it is a loop, so the limiter must come round to where it began. */
export function level(s: Sample, target: number, again = false): { s: Sample; gain: number } {
  const now = overall(s); if (now < -90) return { s, gain: 1 }; const gain = Math.pow(10, (target - now) / 20); return { s: hold(s, gain, again), gain };
}
/** Turns music up or down by a factor, holding its peaks under -1 dB. */
export function hold(s: Sample, gain: number, again = false): Sample {
  const l = s.l.map(x => x * gain), r = (s.r ?? s.l).map(x => x * gain); if (peakOf({ sr: s.sr, l, r }) <= CEIL) return { sr: s.sr, l, ...(s.r ? { r } : {}) };
  const u = makeFx('limit', s.sr), c = { sr: s.sr, sps: 1, pos: 0 }, p = { gain: 0, ceil: -1, rel: 0.12 }, look = Math.min(500, Math.round(s.sr * 0.003)), n = l.length, a = new Float32Array(n), b = new Float32Array(n), x = new Float32Array(128), y = new Float32Array(128), from = again ? -n : 0; // the limiter answers a moment late, so what it gives is moved back
  for (let i = from; i < n + look; i += 128) { for (let j = 0; j < 128; j++) { const q = again ? (((i + j) % n) + n) % n : i + j; x[j] = q < n ? l[q]! : 0; y[j] = q < n ? r[q]! : 0; } u.run(x, y, 128, p, c); for (let j = 0; j < 128; j++) { const q = i + j - look; if (q >= 0 && q < n) { a[q] = x[j]!; b[q] = y[j]!; } } } return { sr: s.sr, l: a, ...(s.r ? { r: b } : {}) };
}
/** The same measurement while music plays: feed it what is heard, ask how loud the last three seconds were. */
export class Meter {
  private f = [new Shelf(), new Shelf(), new Shelf(), new Shelf()]; private w = new Float64Array(30); private i = 0; private n = 0; private sum = 0; private hop: number;
  constructor(sr: number) { this.hop = Math.round(sr / 10); for (const k of [0, 2]) { this.f[k]!.set(2, 1500, 4, 0.71, sr); this.f[k + 1]!.set(3, 38, 0, 0.5, sr); } }
  add(L: Float32Array, R: Float32Array) { const [a, b, c, d] = this.f as [Shelf, Shelf, Shelf, Shelf]; for (let i = 0; i < L.length; i++) { const x = b.run(a.run(L[i]!)), y = d.run(c.run(R[i]!)); this.sum += x * x + y * y; if (++this.n >= this.hop) { this.w[this.i] = this.sum / this.hop; this.i = (this.i + 1) % 30; this.n = 0; this.sum = 0; } } }
  get now(): number { let s = 0, n = 0; for (const x of this.w) if (x > 0) { s += x; n++; } return n < 4 ? -100 : lufs(s / n); }
  clear() { this.w.fill(0); this.sum = 0; this.n = 0; }
}
