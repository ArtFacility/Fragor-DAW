// Sound from a picture: time goes across, pitch goes up, brightness is strength. Four brushes, each on a plane of its own. The same picture always sounds the same.
import { Svf, TAU, clamp, hz } from './dsp.ts';
import { capture, keysOf, RATE, type Plan, type Take } from './capture.ts';
import type { Multi } from './types.ts';

export const W = 128, H = 168, BRUSHES = ['Soft', 'Sharp', 'Bubbly', 'Noise'] as const, KEY = 24, OCT = 24; // columns, rows. KEY: the row of the key that is played. OCT: rows of an octave, so seven octaves in all
const PLANE = W * H, ALL = PLANE * 4, LOW = 40, SPAN = 9; // a sound effect has nine octaves, from 40 Hz
/** len: seconds. wide: a sound effect, whose rows are fixed pitches; otherwise they are counted from the key. snap: only overtones of the key. hold: goes on with its last moment while the key is down. let: seconds to fade when it is let go. px: the picture, packed. */
export interface Picture { len: number; px: string; wide?: boolean; snap?: boolean; hold?: boolean; let?: number }
/** The picture laid open: strengths 0..15, for each brush its rows from the lowest up, each from left to right. */
export type Cells = Uint8Array;
export const blank = (): Cells => new Uint8Array(ALL);
export const cell = (plane: number, row: number, col: number) => plane * PLANE + row * W + col;
export const MAX = 64 * 1024; // letters of a packed picture; it never needs more

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', BACK = new Uint8Array(128).fill(255); for (let i = 0; i < 64; i++) BACK[B64.charCodeAt(i)] = i;
function to64(b: Uint8Array): string { let s = ''; for (let i = 0; i < b.length; i += 3) { const x = b[i]! << 16 | (b[i + 1] ?? 0) << 8 | (b[i + 2] ?? 0); s += B64[x >> 18]! + B64[x >> 12 & 63]! + (i + 1 < b.length ? B64[x >> 6 & 63]! : '') + (i + 2 < b.length ? B64[x & 63]! : ''); } return s; }
function from64(s: string, at: number): Uint8Array | null { const n = s.length - at, o = new Uint8Array(Math.floor(n * 3 / 4)); let x = 0, bits = 0, k = 0; for (let i = at; i < s.length; i++) { const v = BACK[s.charCodeAt(i)] ?? 255; if (v > 63) return null; x = (x << 6 | v) & 0xffffff; bits += 6; if (bits >= 8) { bits -= 8; o[k++] = x >> bits & 255; } } return o.subarray(0, k); }
/** Packs a picture: runs of the same strength, or two cells to a byte where that is shorter. */
export function pack(c: Cells): string {
  const o: number[] = []; for (let i = 0; i < ALL && o.length <= ALL / 2;) { const v = c[i]!; let n = 1; while (i + n < ALL && c[i + n] === v && n < 65535) n++; i += n; if (n <= 14) o.push(v << 4 | n); else if (n < 270) o.push(v << 4 | 15, n - 15); else o.push(v << 4, n >> 8, n & 255); }
  if (o.length <= ALL / 2) return 'r' + to64(Uint8Array.from(o)); const p = new Uint8Array(ALL / 2); for (let i = 0; i < p.length; i++) p[i] = c[i * 2]! << 4 | c[i * 2 + 1]!; return 'p' + to64(p);
}
/** Opens a packed picture, or null if it is damaged or not one. */
export function unpack(s: unknown): Cells | null {
  if (typeof s !== 'string' || s.length > MAX) return null; const kind = s[0], b = kind === 'r' || kind === 'p' ? from64(s, 1) : null; if (!b) return null; const c = blank();
  if (kind === 'p') { if (b.length !== ALL / 2) return null; for (let i = 0; i < b.length; i++) { c[i * 2] = b[i]! >> 4; c[i * 2 + 1] = b[i]! & 15; } return c; }
  let i = 0; for (let k = 0; k < b.length; k++) { const v = b[k]! >> 4; let n = b[k]! & 15; if (n === 15) n = 15 + (b[++k] ?? 0); else if (!n) { n = (b[k + 1] ?? 0) << 8 | (b[k + 2] ?? 0); k += 2; } if (!n || i + n > ALL) return null; if (v) c.fill(v, i, i + n); i += n; } return i === ALL ? c : null;
}
const open = new WeakMap<Picture, Cells>();
export function cellsOf(p: Picture): Cells { let c = open.get(p); if (!c) open.set(p, (c = unpack(p.px) ?? blank())); return c; }
/** A picture from somewhere else, brought within its limits, or null if there is none in it. */
export function checked(p: unknown): Picture | null {
  if (!p || typeof p !== 'object') return null; const q = p as Record<string, unknown>; if (!unpack(q.px)) return null; const num = (v: unknown, a: number, b: number, d: number) => (typeof v === 'number' && isFinite(v) ? clamp(v, a, b) : d);
  return { len: num(q.len, 0.05, 8, 1.5), px: q.px as string, ...(q.wide === true ? { wide: true } : {}), ...(q.snap === true ? { snap: true } : {}), ...(q.hold === true ? { hold: true } : {}), ...(q.let === undefined ? {} : { let: num(q.let, 0.01, 6, 0.3) }) };
}

// ---- Drawing ----
/** One touch of the brush. size: how many rows it reaches up and down; it is as wide as it is high on the screen. strength 0 rubs out, on every plane. */
export function dab(c: Cells, plane: number, col: number, row: number, size: number, strength: number) {
  const rx = Math.max(0.5, size * 0.4), ry = Math.max(0.5, size);
  for (let r = Math.max(0, Math.ceil(row - ry)); r <= Math.min(H - 1, Math.floor(row + ry)); r++) for (let x = Math.max(0, Math.ceil(col - rx)); x <= Math.min(W - 1, Math.floor(col + rx)); x++) {
    const d = ((r - row) / (ry + 0.5)) ** 2 + ((x - col) / (rx + 0.5)) ** 2; if (d > 1) continue; if (!strength) { for (let p = 0; p < 4; p++) c[cell(p, r, x)] = 0; continue; } const i = cell(plane, r, x), v = Math.max(1, Math.round(strength * (1 - d * 0.6))); if (v > c[i]!) c[i] = v;
  }
}
/** A line of touches. */
export function line(c: Cells, plane: number, x0: number, y0: number, x1: number, y1: number, size: number, strength: number, end = strength) { const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2)); for (let i = 0; i <= n; i++) { const u = i / n, s = strength ? Math.max(1, strength + (end - strength) * u) : 0; dab(c, plane, x0 + (x1 - x0) * u, y0 + (y1 - y0) * u, size, s); } }
export function blur(c: Cells): Cells { const o = blank(); for (let p = 0; p < 4; p++) for (let r = 0; r < H; r++) for (let x = 0; x < W; x++) { let s = 0, n = 0; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const a = r + i, b = x + j; if (a < 0 || b < 0 || a >= H || b >= W) continue; const w = (i ? 1 : 2) * (j ? 1 : 2); s += c[cell(p, a, b)]! * w; n += w; } o[cell(p, r, x)] = Math.round(s / n); } return o; }
export function move(c: Cells, dx: number, dy: number): Cells { const o = blank(); for (let p = 0; p < 4; p++) for (let r = 0; r < H; r++) { const a = r - dy; if (a < 0 || a >= H) continue; for (let x = Math.max(0, dx); x < Math.min(W, W + dx); x++) o[cell(p, r, x)] = c[cell(p, a, x - dx)]!; } return o; }

// ---- Reading it ----
const AMP = Float64Array.from({ length: 16 }, (_, v) => (v ? Math.pow(10, (v - 15) * 0.15) : 0)); // 3 dB from one strength to the next
/** Something that sounds from column c on: its row and level in each. lo, hi: the edges of a band of noise. */
interface Track { c: number; row: number[]; amp: number[]; lo: number[]; hi: number[] }
interface Seg { row: number; amp: number; lo: number; hi: number; fill?: boolean }
/** The strokes in one column. Whole: as bands. Otherwise as tones: one for a line, several where an area is filled. */
function segments(c: Cells, plane: number, x: number, whole: boolean): Seg[] {
  const v = (r: number, k = x) => (k < 0 || k >= W ? 0 : c[cell(plane, r, k)]!), out: Seg[] = [];
  const add = (lo: number, hi: number) => {
    let top = 0, s = 0, m = 0, e = 0; for (let r = lo; r <= hi; r++) { const q = v(r), a = AMP[q]!; top = Math.max(top, q); s += a; m += a * r; e += a * a; } if (whole) { out.push({ row: m / s, amp: Math.sqrt(e / (hi - lo + 1)), lo, hi }); return; }
    let a = hi, b = lo; for (let r = lo; r <= hi; r++) if (v(r) >= top - 2) { a = Math.min(a, r); b = Math.max(b, r); } const full = (k: number) => { let n = 0; for (let r = a; r <= b; r++) if (v(r, k)) n++; return n >= (b - a + 1) * 0.6; };
    if (b - a > 9 && (full(x - 1) || full(x + 1))) { for (let r = lo; r <= hi; r++) if (r % 6 === 3) out.push({ row: r, amp: AMP[v(r)]!, lo: r, hi: r, fill: true }); } else out.push({ row: m / s, amp: AMP[top]!, lo, hi });
  };
  for (let r = 0; r < H; r++) { if (!v(r)) continue; let lo = r, peak = v(r), low = peak, at = r; // a dip of three between two strong rows parts them
    for (r++; r < H && v(r); r++) { const q = v(r); if (whole) continue; if (q > low + 2 && peak > low + 2) { add(lo, at); lo = at + 1; peak = low = q; } else if (q >= peak) peak = low = q; else if (q < low) { low = q; at = r; } } if (lo < r) add(lo, r - 1); }
  return out;
}
/** Joins the strokes of neighbouring columns: what lies close or touches is one sound that glides. */
function follow(c: Cells, plane: number, whole: boolean): Track[] {
  const all: Track[] = []; let live: Track[] = [];
  for (let x = 0; x < W; x++) {
    const segs = segments(c, plane, x, whole), pairs: [number, Track, Seg][] = []; for (const t of live) for (const s of segs) { const d = Math.abs(t.row.at(-1)! - s.row), gap = Math.max(s.lo - t.hi.at(-1)!, t.lo.at(-1)! - s.hi); if (d <= 5 || gap <= 1) pairs.push([d, t, s]); }
    pairs.sort((a, b) => a[0] - b[0]); const next: Track[] = [], done = new Set<Track | Seg>(); for (const [, t, s] of pairs) { if (done.has(t) || done.has(s)) continue; done.add(t).add(s); t.row.push(s.row); t.amp.push(s.amp); t.lo.push(s.lo); t.hi.push(s.hi); next.push(t); }
    for (const s of segs) if (!done.has(s)) { const t = { c: x, row: [s.row], amp: [s.amp], lo: [s.lo], hi: [s.hi] }; all.push(t); next.push(t); } live = next;
  } return all;
}
/** The row of an overtone, and the overtone nearest to a row. A half is the octave below. */
const rowOf = (n: number) => KEY + OCT * Math.log2(n), nearest = (row: number) => { const n = Math.pow(2, (row - KEY) / OCT); if (n < 0.75) return 0.5; const a = Math.max(1, Math.floor(n)); return n * n > a * (a + 1) ? a + 1 : a; };
/** The same strokes, but every one on an overtone: a line on the nearest, a filled area on all that lie in it. */
function tuned(c: Cells, plane: number): Track[] {
  const on = new Map<number, Float64Array>(), put = (n: number, x: number, a: number) => { let l = on.get(n); if (!l) on.set(n, (l = new Float64Array(W))); l[x] = Math.max(l[x]!, a); };
  for (let x = 0; x < W; x++) { for (const s of segments(c, plane, x, false)) if (!s.fill) put(nearest(s.row), x, s.amp); else for (let n = Math.max(1, Math.ceil(Math.pow(2, (s.lo - 3.5 - KEY) / OCT))); rowOf(n) < s.lo + 3; n++) put(n, x, AMP[c[cell(plane, Math.min(H - 1, Math.max(0, Math.round(rowOf(n)))), x)]!]!); }
  const out: Track[] = []; for (const [n, l] of on) { const row = rowOf(n); for (let x = 0; x < W; x++) if (l[x]) { const t: Track = { c: x, row: [], amp: [], lo: [], hi: [] }; for (; x < W && l[x]; x++) { t.row.push(row); t.amp.push(l[x]!); } out.push(t); } } return out;
}
interface Read { soft: Track[]; sharp: Track[]; noise: Track[]; cells: Cells }
const known = new WeakMap<Picture, Read>();
function read(p: Picture): Read { let r = known.get(p); if (!r) { const c = cellsOf(p), t = (k: number) => (p.snap && !p.wide ? tuned(c, k) : follow(c, k, false)); known.set(p, (r = { cells: c, soft: t(0), sharp: t(1), noise: follow(c, 3, true) })); } return r; }
export const isBlank = (p: Picture) => cellsOf(p).every(v => !v);
/** Whether its last moment goes on while a key is held. */
export const holds = (p: Picture) => { if (!p.hold) return false; const c = cellsOf(p); for (let r = 0; r < H * 4; r++) if (c[r * W + W - 1]) return true; return false; };

// ---- Sounding it ----
/** A chance, 0..1, that belongs to a place in the picture, so that painting elsewhere doesn't change it. */
const luck = (a: number, b: number, c: number, d: number) => { let x = Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 7, 0x85ebca6b) ^ Math.imul(c + 13, 0xc2b2ae35) ^ Math.imul(d + 29, 0x27d4eb2f); x = Math.imul(x ^ x >>> 15, 0x2c1b3c6d); x = Math.imul(x ^ x >>> 12, 0x297a2d39); return ((x ^ x >>> 15) >>> 0) / 4294967296; };
const STEP = 32;
/** The sound of a picture. f0: the pitch of the key, or for a sound effect how much higher than drawn (1: as drawn). hold: seconds its last moment goes on for. stretch: times as long. */
const heard = new WeakMap<Picture, Map<string, Float32Array>>(), nameOf = (f0: number, o: { sr?: number; seed?: number; hold?: number; stretch?: number }) => [f0.toFixed(4), o.sr ?? RATE, o.seed ?? 1, o.hold ?? 0, (o.stretch ?? 1).toFixed(4)].join();
/** Takes a sound that was worked out elsewhere, so that asking for it costs nothing. */
export function remember(p: Picture, f0: number, o: { sr?: number; seed?: number; hold?: number; stretch?: number }, b: Float32Array) { let l = heard.get(p); if (!l) heard.set(p, (l = new Map())); if (l.size > 6) l.delete([...l.keys()][0]!); l.set(nameOf(f0, o), b); }
export function renderPaint(p: Picture, f0: number, o: { sr?: number; seed?: number; hold?: number; stretch?: number } = {}): Float32Array { const l = heard.get(p)?.get(nameOf(f0, o)); if (l) return l; const b = work(p, f0, o); if (!o.hold) remember(p, f0, o, b); return b; }
function work(p: Picture, f0: number, o: { sr?: number; seed?: number; hold?: number; stretch?: number }): Float32Array {
  const sr = o.sr ?? RATE, seed = o.seed ?? 1, len = clamp(p.len * (o.stretch ?? 1), 0.02, 12), more = o.hold ?? 0, n = Math.max(256, Math.round((len + more) * sr)), out = new Float32Array(n), dt = len / W, { soft, sharp, noise, cells } = read(p), base = p.wide ? LOW * f0 : f0, per = p.wide ? (H - 1) / SPAN : OCT, from = p.wide ? 0 : KEY, F = (row: number) => base * Math.pow(2, (row - from) / per), ref = p.wide ? 300 : f0, tilt = (f: number) => Math.pow(Math.max(1, f / ref), -0.4), top = sr * 0.45;
  /** A value along a track at a moment, in columns. */
  const at = (l: number[], c: number, x: number) => { const u = x - 0.5 - c; if (u <= 0) return l[0]!; const i = Math.floor(u); return i >= l.length - 1 ? l.at(-1)! : l[i]! + (l[i + 1]! - l[i]!) * (u - i); }, fade = Math.min(0.5, Math.max(0.12, 0.004 / dt)), stays = (t: Track) => more > 0 && t.c + t.amp.length === W;
  /** Its level: it comes in at its first column, at once if it is struck, and goes out at its last. */
  const level = (t: Track, x: number, hard: boolean) => { const a = x - t.c, b = t.c + t.amp.length - x; return at(t.amp, t.c, x) * (hard ? Math.min(1, a * dt / 0.0008) : Math.min(1, a / fade)) * (stays(t) ? 1 : clamp(b / fade, 0, 1)); };
  const tone = (t: Track, k: number, hard: boolean, id: number) => {
    const i0 = Math.round(t.c * dt * sr), i1 = stays(t) ? n : Math.min(n, Math.round((t.c + t.amp.length) * dt * sr)), step = hard ? 8 : STEP; let ph = hard ? 0 : luck(seed, id, k, 1), was = 0;
    for (let i = i0; i < i1; i += step) {
      const m = Math.min(step, i1 - i), x = (i + m) / sr / dt, f = F(at(t.row, t.c, (i + m / 2) / sr / dt)) * k, s = (i + m - i0) / sr; let a = f < top ? level(t, x, hard) * tilt(f) * Math.min(1, (top - f) / top * 12) : 0; if (hard) a *= Math.pow(k, -1.15) * (k === 1 ? 1 : 0.22 + 0.78 * Math.exp(-s / 0.09)) * (1 + 0.9 * Math.exp(-s / 0.018));
      const w = TAU * f / sr, cr = Math.cos(w), ci = Math.sin(w), g = (a - was) / m; let re = Math.cos(TAU * ph), im = Math.sin(TAU * ph), e = was; for (let j = i; j < i + m; j++) { e += g; out[j]! += im * e; const q = re * cr - im * ci; im = re * ci + im * cr; re = q; } was = a; ph += f * m / sr; ph -= Math.floor(ph);
    }
  };
  soft.forEach((t, j) => tone(t, 1, false, j)); sharp.forEach((t, j) => { for (let k = 1; k <= 8; k++) tone(t, k, true, j + 5000); });
  noise.forEach((t, j) => {
    const i0 = Math.round(t.c * dt * sr), i1 = stays(t) ? n : Math.min(n, Math.round((t.c + t.amp.length) * dt * sr)), q = [new Svf(), new Svf(), new Svf(), new Svf()] as const, thin = t.hi.reduce((s, h, k) => s + h - t.lo[k]! + 1, 0) / t.hi.length < per * 0.7; let s = Math.floor(luck(seed, j, t.c, 2) * 2147483646) | 1, a = 0, was = 0, k = 1; // a thin stroke rings around its middle, a thick one has two edges
    for (let i = i0; i < i1; i++) {
      if (((i - i0) & (STEP - 1)) === 0) {
        const x = (i + STEP) / sr / dt, lo = Math.min(top, F(at(t.lo, t.c, x) - 0.5)), hi = Math.min(top, F(at(t.hi, t.c, x) + 0.5)), mid = Math.sqrt(lo * hi), wide = hi - lo; was = i === i0 ? 0 : a; a = level(t, x, false) * 0.62 / Math.sqrt(Math.max(wide, mid * 0.02) / (sr / 2)) * tilt(mid) * (lo >= top ? 0 : 1);
        if (thin) { k = clamp(wide / mid * 1.3, 0.04, 2); q[0].set(mid, 1 - k / 2, sr); q[1].set(mid, 1 - k / 2, sr); } else { q[0].set(hi, 0.1, sr); q[1].set(hi, 0.1, sr); q[2].set(lo, 0.1, sr); q[3].set(lo, 0.1, sr); }
      }
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5; let y = s / 2147483648; if (thin) { q[0].run(y); q[1].run(q[0].band * k); y = q[1].band * k; } else { q[2].run(q[1].run(q[0].run(y))); q[3].run(q[2].high); y = q[3].high; } out[i]! += y * (was + (a - was) * (((i - i0) & (STEP - 1)) / STEP));
    }
  });
  // Bubbles: small pops that rise, more of them where more is painted.
  let many = 0; for (let i = 2 * PLANE; i < 3 * PLANE; i++) many += cells[i]!; const rate = Math.min(8, 420 * len * 15 / Math.max(1, many)) * dt, cols = Math.round((len + more) / dt); // at most about 420 a second
  if (many) for (let r = 0; r < H; r++) for (let x = 0; x < cols; x++) { const v = cells[cell(2, r, Math.min(W - 1, x))]!; if (!v || luck(seed, r, x, 3) >= rate * v / 15) continue; const f = Math.min(top / 2, F(p.snap && !p.wide ? rowOf(nearest(r)) : r + luck(seed, r, x, 4) - 0.5)), long = clamp(9 / f, 0.018, 0.09) * (0.7 + 0.8 * luck(seed, r, x, 5)), i0 = Math.round((x + luck(seed, r, x, 6)) * dt * sr), m = Math.min(n - i0, Math.round(long * 1.4 * sr)), g = AMP[v]! * tilt(f) * (0.35 + 0.65 * luck(seed, r, x, 7)), up = 0.35 / long; for (let i = 0; i < m; i++) { const t = i / sr; out[i0 + i]! += Math.sin(TAU * f * t * (1 + t * up)) * Math.exp(-4.6 * t / long) * Math.min(1, t * 700, (m - i) / 60) * g; } }
  let hi = 0; for (let i = 0; i < n; i++) hi = Math.max(hi, Math.abs((out[i]! *= 0.3))); if (hi > 0.98) for (let i = 0; i < n; i++) out[i]! *= 0.98 / hi; if (!more) for (let i = 0, f = Math.min(n, Math.round(sr * 0.003)); i < f; i++) out[n - 1 - i]! *= i / f; return out;
}

// ---- As an instrument ----
const MORE = 1.3;
/** The keys it is worked out for; those between are played a little faster or slower. */
export const planOf = (p: Picture): Plan => { const on = holds(p); return { lo: 24, hi: 96, step: 6, hold: p.len + (on ? MORE : 0), tail: 0, vels: [0.8], ...(on ? { still: p.len } : { once: true }) }; };
export const takeOf = (p: Picture, key: number): Take => ({ key, vel: 0.8, s: { sr: RATE, l: renderPaint(p, hz(key), { hold: holds(p) ? MORE : 0 }) } });
export const multiOf = (name: string, p: Picture, takes: Take[], plan = planOf(p)): Multi => capture(name, takes, plan, p.let ?? 0.3);
/** One key only, spread over all: ready at once, for a first listen. */
export const quickly = (name: string, p: Picture, key = 60): Multi => multiOf(name, p, [takeOf(p, key)], { ...planOf(p), lo: key, hi: key });
export const paintMulti = (name: string, p: Picture): Multi => multiOf(name, p, keysOf(planOf(p)).map(k => takeOf(p, k)));

// ---- Pictures to start from ----
type Start = Omit<Picture, 'px'> & { draw: (c: Cells) => void };
const rows = (...n: number[]) => n.map(rowOf), hold = (c: Cells, plane: number, row: number, size: number, a: number, b = a, x0 = 0, x1 = W - 1) => line(c, plane, x0, row, x1, row, size, a, b);
export const STARTS: Record<string, Start> = {
  Pipe: { len: 1.2, snap: true, hold: true, let: 0.25, draw: c => { rows(1, 2, 3, 4, 6).forEach((r, i) => hold(c, 0, r, 1, 15 - i * 2)); hold(c, 3, KEY + 60, 6, 8, 3); } },
  Pluck: { len: 1.4, snap: true, let: 0.3, draw: c => { rows(1, 2, 3, 4, 5, 6, 8).forEach((r, i) => hold(c, i < 3 ? 1 : 0, r, 1, 15 - i, 1, 0, W - 1 - i * 16)); } },
  Bell: { len: 3, let: 1.2, draw: c => { [1, 2, 2.76, 5.4, 8.9, 13.3].forEach((n, i) => hold(c, i > 3 ? 1 : 0, rowOf(n), 1, 15 - i, 1, 0, W - 1 - i * 18)); } },
  Choir: { len: 1.6, snap: true, hold: true, let: 0.6, draw: c => { for (let n = 1; n < 14; n++) { const near = Math.max(Math.exp(-((n - 3) ** 2) / 3), Math.exp(-((n - 9) ** 2) / 4) * 0.7, n === 1 ? 0.8 : 0); if (near > 0.12) { const v = Math.round(5 + near * 10); line(c, 0, 0, rowOf(n), 20, rowOf(n), 0, 2, v); hold(c, 0, rowOf(n), 0, v, v, 20); } } hold(c, 3, KEY + 80, 9, 4); } },
  'Glass bubbles': { len: 2, snap: true, let: 0.8, draw: c => { line(c, 2, 0, KEY + 24, W - 1, KEY + 96, 9, 14, 6); hold(c, 0, KEY, 1, 12, 1); } },
  Rise: { len: 1, wide: true, draw: c => { line(c, 0, 0, 40, W - 1, 125, 1, 8, 15); line(c, 3, 0, 60, W - 1, 145, 6, 3, 11); } },
  Zap: { len: 0.35, wide: true, draw: c => { line(c, 1, 0, 140, 100, 45, 1, 15, 4); line(c, 3, 0, 150, 60, 90, 8, 10, 2); } },
  Stream: { len: 2.5, wide: true, draw: c => { hold(c, 2, 85, 26, 10); hold(c, 3, 120, 22, 4); } },
  Wind: { len: 3, wide: true, draw: c => { for (let i = 0; i < 6; i++) line(c, 3, i * 21, 70 + (i % 2) * 24, i * 21 + 21, 70 + ((i + 1) % 2) * 24, 10, 8 + (i % 3) * 3, 8 + ((i + 1) % 3) * 3); } },
  Blip: { len: 0.3, wide: true, draw: c => { hold(c, 1, 92, 1, 14, 10, 0, 50); hold(c, 1, 104, 1, 15, 2, 54); } },
};
export function startOf(name: string): Picture { const { draw, ...p } = STARTS[name]!, c = blank(); draw(c); return { ...p, px: pack(c) }; }
