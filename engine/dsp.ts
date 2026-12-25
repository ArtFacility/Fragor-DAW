export const TAU = Math.PI * 2;
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const db = (v: number) => Math.pow(10, v / 20);
export const hz = (key: number) => 440 * Math.pow(2, (key - 69) / 12);

const TAB = Float32Array.from({ length: 4097 }, (_, i) => Math.sin(TAU * i / 4096));
/** Sine of a phase counted in turns; a table, several times faster than Math.sin. */
export function sine(p: number): number { const x = (p - Math.floor(p)) * 4096, i = x | 0, a = TAB[i]!; return a + (TAB[i + 1]! - a) * (x - i); }

/** A small seeded generator, so a render can be repeated exactly. */
export class Rng {
  s: number;
  constructor(seed = 1) { this.s = seed | 0; }
  next(): number { let t = (this.s = (this.s + 0x6d2b79f5) | 0); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
  bi(): number { return this.next() * 2 - 1; }
}

/** Rounds the corner of a jump in a saw or square, which would otherwise ring with false high tones. */
export function blep(p: number, dt: number): number {
  if (p < dt) { const x = p / dt; return x + x - x * x - 1; }
  if (p > 1 - dt) { const x = (p - 1) / dt; return x * x + x + x + 1; }
  return 0;
}
export const saw = (p: number, dt: number) => 2 * p - 1 - blep(p, dt);
export function pulse(p: number, dt: number, w: number): number {
  const q = p + 1 - w;
  return (p < w ? 1 : -1) + blep(p, dt) - blep(q >= 1 ? q - 1 : q, dt);
}
export const tri = (p: number) => 4 * Math.abs(p - 0.5) - 1;

/** Attack, decay, sustain, release. off() starts the release; done when silent. */
export class Env {
  v = 0; st = 3; private hold = 0; private ai = 0; private dk = 0; private s = 0; private rk = 0;
  on(a: number, d: number, s: number, r: number, sr: number, hold = 0) { this.v = 0; this.st = 0; this.hold = hold * sr; this.set(a, d, s, r, sr); }
  set(a: number, d: number, s: number, r: number, sr: number) {
    this.ai = 1 / Math.max(1, a * sr); this.dk = 1 - Math.exp(-4.6 / Math.max(1, d * sr)); this.s = s; this.rk = Math.exp(-6.9 / Math.max(32, r * sr));
  }
  off() { if (this.st < 2) this.st = 2; }
  next(): number {
    if (this.st === 0) { this.v += this.ai; if (this.v >= 1) { this.v = 1; this.st = 1; } }
    else if (this.st === 1) { if (this.hold > 0) { this.hold--; return this.v; } this.v += (this.s - this.v) * this.dk; if (this.s < 0.0001 && this.v < 0.0002) { this.v = 0; this.st = 3; } }
    else if (this.st === 2) { this.v *= this.rk; if (this.v < 0.0002) { this.v = 0; this.st = 3; } }
    return this.v;
  }
}

/** State-variable filter; stays stable while its cutoff moves. */
export class Svf {
  a = 0; b = 0; g = 0; k = 1; h = 0; low = 0; band = 0; high = 0;
  set(fc: number, res: number, sr: number) { this.g = Math.tan(Math.PI * clamp(fc, 10, sr * 0.49) / sr); this.k = 2 - 2 * clamp(res, 0, 0.985); this.h = 1 / (1 + this.g * (this.g + this.k)); }
  run(x: number): number {
    this.high = (x - (this.g + this.k) * this.a - this.b) * this.h;
    const v = this.g * this.high; this.band = v + this.a; this.a = this.band + v;
    const w = this.g * this.band; this.low = w + this.b; this.b = this.low + w;
    if (!(Math.abs(this.b) < 1e6)) this.reset();
    return this.low;
  }
  reset() { this.a = this.b = this.low = this.band = this.high = 0; }
}

/** Cubic interpolation between samples. */
export function read(d: Float32Array, pos: number): number {
  const i = Math.floor(pos), f = pos - i, n = d.length;
  if (i < 0 || i >= n) return 0;
  const b = d[i]!, a = i > 0 ? d[i - 1]! : b, c = i + 1 < n ? d[i + 1]! : 0, e = i + 2 < n ? d[i + 2]! : 0;
  const m = 0.5 * (c - a), q = a - 2.5 * b + 2 * c - 0.5 * e, w = 0.5 * (e - a) + 1.5 * (b - c);
  return ((w * f + q) * f + m) * f + b;
}
