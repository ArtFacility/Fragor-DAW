// From a sung or hummed line to notes. First its pitch is followed (the YIN method: how far must the wave move to look like itself again),
// then the line is cut into notes, then those are fitted to the grid and the scale. The sound itself is never kept, only its pitch and strength.
import type { Note } from './types.ts';

/** One moment, 100 a second. k: the pitch as a key with a fraction, 0 for none. e: how loud. */
export interface Moment { k: number; e: number }
/** A sung note, in seconds. k has a fraction. */
export interface Sung { t: number; d: number; k: number; v: number }
export const HOP = 0.01; const RATE = 14700, STEP = 147, WIDE = 300, FAR = 212, NEAR = 13, LO = 28, HI = 89;

/** Follows one voice from 70 to 1000 Hz while it comes in, in pieces of any size. */
export class Follower {
  line: Moment[] = []; private buf = new Float32Array(WIDE + FAR + 2); private n = 0; private skip: number; private at = 0; private d = new Float32Array(FAR + 2); private z = new Float64Array(6); private a: number; private g: number; private hp: number;
  constructor(sr: number) { this.skip = sr / RATE; this.a = Math.exp(-2 * Math.PI * 3000 / sr); this.g = 1 - this.a; this.hp = Math.exp(-2 * Math.PI * 55 / sr); }
  /** The time of a moment: the middle of what it was measured from. */
  static time(i: number) { return i * HOP + (WIDE + 80) / 2 / RATE; }
  add(x: Float32Array) {
    const { z, buf, a, g, hp } = this;
    for (let i = 0; i < x.length; i++) {
      const s = Number.isFinite(x[i]) ? x[i]! : 0; z[0] = s + hp * z[0]!; const h = z[0]! - z[1]!; z[1] = z[0]!; z[2] = z[2]! * a + h * g; z[3] = z[3]! * a + z[2]! * g; z[4] = z[4]! * a + z[3]! * g; this.at++; if (this.at < this.skip) continue; this.at -= this.skip;
      buf[this.n++] = z[4]!; if (this.n === buf.length) { this.line.push(this.look()); buf.copyWithin(0, STEP); this.n -= STEP; }
    }
  }
  private look(): Moment {
    const { buf, d } = this; let e = 0; for (let j = 0; j < buf.length; j++) e += buf[j]! * buf[j]!; e = Math.sqrt(e / buf.length); if (e < 1e-4) return { k: 0, e };
    let sum = 0, best = 0, low = 1; d[0] = 1; for (let t = 1; t <= FAR + 1; t++) { let x = 0; for (let j = 0; j < WIDE; j++) { const y = buf[j]! - buf[j + t]!; x += y * y; } sum += x; d[t] = sum > 0 ? x * t / sum : 1; }
    for (let t = NEAR; t <= FAR; t++) { if (d[t]! < 0.14) { while (t < FAR && d[t + 1]! < d[t]!) t++; best = t; low = d[t]!; break; } if (d[t]! < low) { low = d[t]!; best = t; } }
    if (!best || low > 0.32 || best >= FAR) return { k: 0, e }; const l = d[best - 1]!, m = d[best]!, r = d[best + 1]!, q = l - 2 * m + r, p = best + (q > 0 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * q))) : 0); return { k: 69 + 12 * Math.log2(RATE / p / 440), e };
  }
}
export function follow(s: Float32Array, sr: number): Moment[] { const f = new Follower(sr); f.add(s); return f.line; }

/** How far the singer is from the piano's tuning, -0.5 to 0.5 of a key. Most people who sing alone are a little off, all the time. */
export function tuning(line: Moment[]) { let x = 0, y = 0; for (let i = 3; i < line.length; i++) { const k = line[i]!.k, was = line[i - 3]!.k; if (!k || !was || Math.abs(k - was) > 0.25) continue; x += Math.cos(k * 2 * Math.PI) * line[i]!.e; y += Math.sin(k * 2 * Math.PI) * line[i]!.e; } return x || y ? Math.atan2(y, x) / (2 * Math.PI) : 0; }

/** Cuts a line into notes: the cheapest way to explain it with keys that stay, silence, and changes that cost something, so vibrato and glides make no extra notes. */
export function notesOf(line: Moment[]): Sung[] {
  const n = line.length; if (!n) return []; const loud = [...line.map(m => m.e)].sort((a, b) => a - b), top = loud[Math.floor(n * 0.97)]!, hush = Math.max(0.0012, top * 0.045, Math.min(loud[Math.floor(n * 0.08)]! * 2.2, top * 0.12)), off = tuning(line), K = HI - LO, S = K + 1; // the last state is silence
  let cost = new Float64Array(S).fill(5), next = new Float64Array(S); cost[K] = 0; const from = new Uint8Array(n * S);
  for (let i = 0; i < n; i++) {
    const m = line[i]!, on = m.k > 0 && m.e > hush; let b = 0; for (let s = 1; s < K; s++) if (cost[s]! < cost[b]!) b = s;
    for (let s = 0; s < K; s++) { let c = cost[s]!, f = s; if (cost[b]! + 7 < c) { c = cost[b]! + 7; f = b; } if (cost[K]! + 3 < c) { c = cost[K]! + 3; f = K; } next[s] = c + (on ? Math.min(1.6, Math.abs(m.k - off - s - LO)) : m.e > hush ? 0.45 : 0.8); from[i * S + s] = f; }
    let c = cost[K]!, f = K; if (cost[b]! + 3 < c) { c = cost[b]! + 3; f = b; } next[K] = c + (on ? 1.35 : 0); from[i * S + K] = f; [cost, next] = [next, cost];
  }
  let s = 0; for (let j = 1; j < S; j++) if (cost[j]! < cost[s]!) s = j; const way = new Uint8Array(n); for (let i = n - 1; i >= 0; i--) { way[i] = s; s = from[i * S + s]!; }
  const out: Sung[] = [], e = line.map((m, i) => (m.e + (line[i - 1] ?? m).e + (line[i + 1] ?? m).e) / 3), put = (a: number, b: number) => { while (a < b && !line[a]!.k) a++; while (b > a && !line[b - 1]!.k) b--; if (b - a < 5) return; const k: number[] = []; let v = 0; for (let i = a; i < b; i++) { if (line[i]!.k) k.push(line[i]!.k - off); v = Math.max(v, e[i]!); } k.sort((x, y) => x - y); const cut = k.slice(Math.floor(k.length * 0.2), Math.ceil(k.length * 0.8)); out.push({ t: Follower.time(a), d: (b - a) * HOP, k: cut.reduce((x, y) => x + y, 0) / cut.length, v: Math.min(1, Math.max(0.25, 0.92 + 20 * Math.log10(v / Math.max(top, 1e-6)) / 34)) }); };
  for (let a = 0, b; a < n; a = b) {
    b = a + 1; while (b < n && way[b] === way[a]) b++; if (way[a] === K) continue;
    // The same key sung twice: the voice gets much softer for a moment between them.
    let start = a, high = 0; for (let i = a; i < b; i++) { high = Math.max(high, e[i]!); if (i - start < 7 || b - i < 7 || e[i]! >= high * 0.6) continue; let low = i, after = 0, j = i; for (; j < b && j < low + 25; j++) { if (e[j]! < e[low]!) { low = j; after = 0; } else after = Math.max(after, e[j]!); if (after > e[low]! / 0.55 && after > high * 0.35) break; } if (j < b && j < low + 25 && b - j > 5) { let up = low; while (up < j && e[up + 1]! < e[low]! * 1.25) up++; put(start, low); start = up; high = after; i = j; } else i = j; } put(start, b);
  }
  return out;
}

export interface Fit { step: number; key?: number; scale?: number[] | null; snap: number; shortest: number; octave: number; shift: number; len: number } // step: seconds. snap: steps, 0 for none. shortest: steps. shift: seconds later. len: steps
/** Sung notes as notes of a pattern. One voice, so no note lies over another. */
export function fit(sung: Sung[], o: Fit): Note[] {
  const near = (k: number) => { if (!o.scale?.length) return Math.round(k); let best = Math.round(k), d = 99; for (let x = Math.floor(k) - 6; x <= k + 7; x++) if (o.scale.includes((((x - (o.key ?? 0)) % 12) + 12) % 12) && Math.abs(x - k) < d - 1e-9) { d = Math.abs(x - k); best = x; } return best; }, grid = (x: number) => (o.snap ? Math.round(x / o.snap) * o.snap : x), l: Note[] = [];
  for (const s of [...sung].sort((a, b) => a.t - b.t)) {
    const a = (s.t + o.shift) / o.step, b = a + s.d / o.step, k = near(s.k) + o.octave * 12, was = l.at(-1); if (b - a < o.shortest) { if (was && was.k === k && a - was.t - was.d < 0.5) was.d = b - was.t; continue; } let t = grid(a), end = grid(b); if (t < 0) { if (b <= 0.25 || a < -2) continue; t = 0; } if (t >= o.len - 0.01) break; if (end - t < Math.max(o.snap, 0.1)) end = t + Math.max(o.snap, 0.1);
    if (was && t <= was.t + 0.01) { if (b - a <= was.d) continue; l.pop(); } else if (was && was.t + was.d > t) was.d = t - was.t; l.push({ t: +t.toFixed(4), d: end - t, k: Math.min(127, Math.max(0, k)), v: +s.v.toFixed(2) });
  }
  return l.map(n => ({ ...n, d: +Math.min(n.d, o.len - n.t).toFixed(4) }));
}
