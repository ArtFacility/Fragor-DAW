import { Svf, TAU, clamp, db, sine } from './dsp.ts';
import type { FxType, Params } from './types.ts';

export interface FxCtx { sr: number; sps: number; pos: number; hits?: Map<string, number[]>; src?: string } // sps: samples per step. hits: where in this block each channel starts notes, for the ducker, which listens to src
export interface FxUnit { run(L: Float32Array, R: Float32Array, n: number, p: Params, c: FxCtx): void }

/** A gentle one-pole low-pass, for tone knobs. */
const pole = (fc: number, sr: number) => 1 - Math.exp(-TAU * Math.min(fc, sr * 0.45) / sr);

export class Shelf { // second-order shelves and a peak (RBJ cookbook)
  b0 = 1; b1 = 0; b2 = 0; a1 = 0; a2 = 0; x1 = 0; x2 = 0; y1 = 0; y2 = 0;
  set(kind: 0 | 1 | 2 | 3, f: number, g: number, q: number, sr: number) {
    const A = Math.pow(10, g / 40), w = TAU * Math.min(f, sr * 0.45) / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q), sq = 2 * Math.sqrt(A) * al; let a0: number;
    if (kind === 1) { this.b0 = 1 + al * A; this.b1 = -2 * c; this.b2 = 1 - al * A; a0 = 1 + al / A; this.a1 = -2 * c; this.a2 = 1 - al / A; }
    else if (kind === 3) { this.b0 = (1 + c) / 2; this.b1 = -(1 + c); this.b2 = (1 + c) / 2; a0 = 1 + al; this.a1 = -2 * c; this.a2 = 1 - al; }
    else { const s = kind === 0 ? 1 : -1;
      this.b0 = A * (A + 1 - s * (A - 1) * c + sq); this.b1 = s * 2 * A * (A - 1 - s * (A + 1) * c); this.b2 = A * (A + 1 - s * (A - 1) * c - sq);
      a0 = A + 1 + s * (A - 1) * c + sq; this.a1 = -s * 2 * (A - 1 + s * (A + 1) * c); this.a2 = A + 1 + s * (A - 1) * c - sq; }
    this.b0 /= a0; this.b1 /= a0; this.b2 /= a0; this.a1 /= a0; this.a2 /= a0;
  }
  run(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = Math.abs(y) < 1e-15 ? 0 : y; return y;
  }
}
class Eq implements FxUnit {
  f = Array.from({ length: 8 }, () => new Shelf());
  run(L: Float32Array, R: Float32Array, n: number, p: Params, c: FxCtx) {
    [L, R].forEach((B, ch) => {
      const [a, b, d, e] = this.f.slice(ch * 4, ch * 4 + 4) as [Shelf, Shelf, Shelf, Shelf], hp = p.cut! > 21;
      a.set(0, 180, p.low!, 0.7, c.sr); b.set(1, p.freq!, p.mid!, 0.9, c.sr); d.set(2, 5000, p.high!, 0.7, c.sr); if (hp) e.set(3, p.cut!, 0, 0.7, c.sr);
      for (let i = 0; i < n; i++) { let x = d.run(b.run(a.run(B[i]!))); if (hp) x = e.run(x); B[i] = x; }
    });
  }
}
class Filter implements FxUnit {
  a = new Svf(); b = new Svf();
  run(L: Float32Array, R: Float32Array, n: number, p: Params, c: FxCtx) {
    const m = p.lfo ? Math.pow(2, p.lfo * Math.sin(TAU * c.pos / p.rate!)) : 1, t = p.type! | 0;
    this.a.set(p.cut! * m, p.res!, c.sr); this.b.set(p.cut! * m, p.res!, c.sr);
    for (let i = 0; i < n; i++) { const l = this.a.run(L[i]!), r = this.b.run(R[i]!); L[i] = t === 0 ? l : t === 1 ? this.a.high : this.a.band; R[i] = t === 0 ? r : t === 1 ? this.b.high : this.b.band; }
  }
}
class Comp implements FxUnit {
  e = 0; g = 1; i = 0;
  run(L: Float32Array, R: Float32Array, n: number, p: Params, c: FxCtx) {
    const at = Math.exp(-1 / (p.atk! * c.sr)), rl = Math.exp(-1 / (p.rel! * c.sr)), mk = db(p.gain!), th = db(p.thr!), k = 1 - 1 / p.ratio!;
    for (let i = 0; i < n; i++) {
      const x = Math.max(Math.abs(L[i]!), Math.abs(R[i]!)), over = x > th ? Math.max(0, 20 * Math.log10(x) - p.thr!) * k : 0;
      this.e = over > this.e ? over + (this.e - over) * at : over + (this.e - over) * rl;
      if ((this.i++ & 7) === 0) this.g = db(-this.e) * mk; const g = this.g; L[i]! *= g; R[i]! *= g;
    }
  }
}
/** Looks 3 ms ahead, so peaks are turned down before they arrive. */
class Limit implements FxUnit {
  l = new Float32Array(512); r = new Float32Array(512); w = 0; g = 1; hold = 0; min = 1;
  run(L: Float32Array, R: Float32Array, n: number, p: Params, c: FxCtx) {
    const pre = db(p.gain!), top = db(p.ceil!), look = Math.min(500, Math.round(c.sr * 0.003)), rl = 1 - Math.exp(-1 / (p.rel! * c.sr)), at = 1 - Math.exp(-5 / look);
    for (let i = 0; i < n; i++) {
      const x = L[i]! * pre, y = R[i]! * pre, pk = Math.max(Math.abs(x), Math.abs(y)), want = pk > top ? top / pk : 1;
      if (want <= this.min) { this.min = want; this.hold = look; } else if (this.hold > 0) this.hold--; else this.min += (want - this.min) * rl;
      this.g += (this.min - this.g) * (this.min < this.g ? at : 1);
      this.l[this.w] = x; this.r[this.w] = y; const q = (this.w - look + 512) & 511; this.w = (this.w + 1) & 511;
      L[i] = clamp(this.l[q]! * this.g, -top, top); R[i] = clamp(this.r[q]! * this.g, -top, top);
    }
  }
}
class Dist implements FxUnit {
  a = 0; b = 0; x = 0; y = 0;
  run(L: Float32Array, R: Float32Array, n: number, p: Params, c: FxCtx) {
    const d = 1 + p.drive! * p.drive! * 60, o = db(p.out!), t = pole(p.tone!, c.sr), m = p.mix!, k = 1 / Math.tanh(Math.min(d, 3));
    const f = (v: number, was: number) => (Math.tanh(v * d) + Math.tanh((v + was) * 0.5 * d)) * 0.5 * k; // averaged with the midpoint: less aliasing
    for (let i = 0; i < n; i++) {
      const l = L[i]!, r = R[i]!; this.a += (f(l, this.x) - this.a) * t; this.b += (f(r, this.y) - this.b) * t; this.x = l; this.y = r;
      L[i] = l * (1 - m) + this.a * m * o; R[i] = r * (1 - m) + this.b * m * o;
    }
  }
}
class Crush implements FxUnit {
  h = 1; a = 0; b = 0;
  run(L: Float32Array, R: Float32Array, n: number, p: Params, c: FxCtx) {
    const q = Math.pow(2, p.bits! - 1), s = p.rate! / c.sr, m = p.mix!;
    for (let i = 0; i < n; i++) { this.h += s; if (this.h >= 1) { this.h -= Math.floor(this.h); this.a = Math.round(L[i]! * q) / q; this.b = Math.round(R[i]! * q) / q; } L[i] = L[i]! * (1 - m) + this.a * m; R[i] = R[i]! * (1 - m) + this.b * m; }
  }
}
class Line { // a delay line read between samples
  d: Float32Array; w = 0; m: number;
  constructor(n: number) { let s = 1; while (s < n + 4) s *= 2; this.d = new Float32Array(s); this.m = s - 1; }
  put(x: number) { this.d[this.w] = Math.abs(x) < 1e-15 ? 0 : x; this.w = (this.w + 1) & this.m; }
  get(t: number): number { const i = t | 0, f = t - i, q = this.w - 1 - i; return this.d[q & this.m]! * (1 - f) + this.d[(q - 1) & this.m]! * f; }
}
class Chorus implements FxUnit {
  a: Line; b: Line; t = 0;
  constructor(sr: number) { this.a = new Line(sr * 0.05); this.b = new Line(sr * 0.05); }
  run(L: Float32Array, R: Float32Array, n: number, p: Params, c: FxCtx) {
    const w = p.depth! * 0.007 * c.sr, base = 0.012 * c.sr, m = p.mix!;
    for (let i = 0; i < n; i++) { this.t += p.rate! / c.sr; const s = sine(this.t), k = sine(this.t + 0.25); this.a.put(L[i]!); this.b.put(R[i]!); L[i] = L[i]! * (1 - m * 0.5) + this.a.get(base + w * s) * m * 0.8; R[i] = R[i]! * (1 - m * 0.5) + this.b.get(base + w * k) * m * 0.8; }
  }
}
class Flanger implements FxUnit {
  a: Line; b: Line; t = 0; x = 0; y = 0;
  constructor(sr: number) { this.a = new Line(sr * 0.02); this.b = new Line(sr * 0.02); }
  run(L: Float32Array, R: Float32Array, n: number, p: Params, c: FxCtx) {
    const w = p.depth! * 0.0045 * c.sr, base = 0.0006 * c.sr + w, f = p.fb!, m = p.mix!;
    for (let i = 0; i < n; i++) { this.t += p.rate! / c.sr; const l = L[i]!, r = R[i]!; this.a.put(l + Math.tanh(this.x * f)); this.b.put(r + Math.tanh(this.y * f)); this.x = this.a.get(base + w * sine(this.t)); this.y = this.b.get(base + w * sine(this.t + 0.12)); L[i] = l * (1 - m * 0.4) + this.x * m * 0.8; R[i] = r * (1 - m * 0.4) + this.y * m * 0.8; }
  }
}
class Phaser implements FxUnit {
  z = new Float32Array(12); t = 0; k = 0; j = 0; x = 0; y = 0;
  run(L: Float32Array, R: Float32Array, n: number, p: Params, c: FxCtx) {
    const { z } = this, m = p.mix!, co = (s: number) => { const g = Math.tan(Math.PI * Math.min(0.45, 700 * Math.pow(2, s * p.depth! * 2.2) / c.sr)); return (g - 1) / (g + 1); };
    for (let i = 0; i < n; i++) {
      if ((i & 15) === 0) { this.k = co(sine(this.t)); this.j = co(sine(this.t + 0.15)); } this.t += p.rate! / c.sr; let l = L[i]! + Math.tanh(this.x * p.fb!), r = R[i]! + Math.tanh(this.y * p.fb!);
      for (let s = 0; s < 6; s++) { const a = this.k * l + z[s]!; z[s] = l - this.k * a; l = a; const b = this.j * r + z[s + 6]!; z[s + 6] = r - this.j * b; r = b; }
      this.x = l; this.y = r; L[i] = L[i]! * (1 - m * 0.4) + l * m * 0.8; R[i] = R[i]! * (1 - m * 0.4) + r * m * 0.8;
    }
  }
}
class Ring implements FxUnit {
  t = 0; s = 0;
  run(L: Float32Array, R: Float32Array, n: number, p: Params, c: FxCtx) { const m = p.mix!; for (let i = 0; i < n; i++) { this.s += 0.4 / c.sr; this.t += p.freq! * (p.move ? Math.pow(2, p.move * sine(this.s)) : 1) / c.sr; const g = 1 - m + sine(this.t) * m * 1.3; L[i]! *= g; R[i]! *= g; } }
}
class Delay implements FxUnit {
  a: Line; b: Line; t = 0; x = 0; y = 0;
  constructor(sr: number) { this.a = new Line(sr * 5); this.b = new Line(sr * 5); }
  run(L: Float32Array, R: Float32Array, n: number, p: Params, c: FxCtx) {
    const want = Math.min(p.time! * c.sps, c.sr * 4.9), f = p.fb!, m = p.mix!, k = pole(p.tone!, c.sr), g = p.ping!;
    if (!this.t) this.t = want;
    for (let i = 0; i < n; i++) {
      this.t += (want - this.t) * 0.0006; const a = this.a.get(this.t), b = this.b.get(this.t), l = L[i]!, r = R[i]!, mid = (l + r) * 0.5;
      this.x += (a - this.x) * k; this.y += (b - this.y) * k;
      this.a.put(l * (1 - g) + mid * g + (this.x * (1 - g) + this.y * g) * f); this.b.put(r * (1 - g) + (this.y * (1 - g) + this.x * g) * (g > 0.5 ? Math.max(f, 0.001) : f));
      L[i] = l + a * m; R[i] = r + b * m;
    }
  }
}
/** Eight delay lines feeding each other through a Hadamard mix. */
class Reverb implements FxUnit {
  ln: Line[]; pre: Line; lp = new Float32Array(8); o = new Float32Array(8); hp = 0; ph = 0; T: number[];
  constructor(sr: number) { this.T = [1559, 1867, 2141, 2399, 2741, 3089, 3433, 3767].map(t => t * sr / 44100); this.ln = this.T.map(t => new Line(t + 40)); this.pre = new Line(sr * 0.21); }
  run(L: Float32Array, R: Float32Array, n: number, p: Params, c: FxCtx) {
    const { ln, lp, o, T } = this, g = T.map(t => Math.pow(10, -3 * t / c.sr / p.size!)), k = pole(1200 + Math.pow(1 - p.damp!, 2) * 14000, c.sr), h = pole(p.cut!, c.sr), m = p.mix!, dry = 1 - m * 0.5, pd = p.pre! * c.sr;
    for (let i = 0; i < n; i++) {
      this.pre.put((L[i]! + R[i]!) * 0.5); const q = this.pre.get(pd); this.hp += (q - this.hp) * h; const x = (q - this.hp) * 0.55;
      this.ph += 0.55 / c.sr;
      for (let j = 0; j < 8; j++) { const v = ln[j]!.get(T[j]! + (j < 2 ? 6 * sine(this.ph + j * 0.25) + 8 : 0)); lp[j]! += (v - lp[j]!) * k; o[j] = lp[j]! * g[j]!; }
      const l = o[0]! - o[2]! + o[4]! - o[6]!, r = o[1]! - o[3]! + o[5]! - o[7]!;
      for (let s = 1; s < 8; s <<= 1) for (let j = 0; j < 8; j++) if (!(j & s)) { const a = o[j]!, b = o[j | s]!; o[j] = a + b; o[j | s] = a - b; }
      for (let j = 0; j < 8; j++) ln[j]!.put(o[j]! * 0.35355339 + (j & 1 ? -x : x));
      L[i] = L[i]! * dry + l * m; R[i] = R[i]! * dry + r * m;
    }
  }
}
/** A line that smears a click into many: the grain of a real room. */
class Smear { d: Float32Array; w = 0; constructor(n: number) { this.d = new Float32Array(Math.max(1, Math.round(n))); } run(x: number, g: number) { const b = this.d[this.w]!, y = b - g * x, v = x + g * y; this.d[this.w] = Math.abs(v) < 1e-15 ? 0 : v; if (++this.w >= this.d.length) this.w = 0; return y; } }
const KINDS = [{ size: 0.62, early: 0.55, smear: 0.6, move: 5 }, { size: 1.35, early: 0.28, smear: 0.7, move: 14 }, { size: 0.8, early: 0, smear: 0.75, move: 10 }], EARLY = [[0.0043, 0.0117, 0.0191, 0.0277, 0.0413], [0.0061, 0.0098, 0.0223, 0.0312, 0.0379]];
/** Room, hall and plate: first reflections, smeared input in stereo, and eight long lines that drift slowly so the tail never rings. */
class Space implements FxUnit {
  ln: Line[]; pre: Line[]; sm: Smear[]; lp = new Float32Array(8); o = new Float32Array(8); hp = [0, 0]; ph = 0; T: number[]; k: (typeof KINDS)[number];
  constructor(sr: number, kind: number) { this.k = KINDS[kind - 1]!; this.T = [1423, 1777, 2069, 2377, 2767, 3163, 3559, 3911].map(t => t * sr / 44100 * this.k.size); this.ln = this.T.map(t => new Line(t + 60)); this.pre = [new Line(sr * 0.27), new Line(sr * 0.27)]; this.sm = [142, 107, 379, 277, 151, 113, 367, 283].map(t => new Smear(t * sr / 44100)); }
  run(L: Float32Array, R: Float32Array, n: number, p: Params, c: FxCtx) {
    const { ln, lp, o, T, sm, hp } = this, { early, smear, move } = this.k, g = T.map(t => Math.pow(10, -3 * t / c.sr / p.size!)), k = pole(1500 + Math.pow(1 - p.damp!, 2) * 15000, c.sr), h = pole(p.cut!, c.sr), m = p.mix!, dry = 1 - m * 0.5, pd = p.pre! * c.sr, [A, B] = this.pre as [Line, Line], tapL = EARLY[0]!.map(t => t * c.sr + pd), tapR = EARLY[1]!.map(t => t * c.sr + pd), mv = move * c.sr / 44100;
    for (let i = 0; i < n; i++) {
      A.put(L[i]!); B.put(R[i]!); let a = A.get(pd), b = B.get(pd); hp[0]! += (a - hp[0]!) * h; hp[1]! += (b - hp[1]!) * h; a = (a - hp[0]!) * 0.5; b = (b - hp[1]!) * 0.5; let el = 0, er = 0; if (early) for (let j = 0; j < 5; j++) { const v = 1 - j * 0.15; el += (A.get(tapL[j]!) * 0.8 + B.get(tapL[j]!) * 0.35) * v; er += (B.get(tapR[j]!) * 0.8 + A.get(tapR[j]!) * 0.35) * v; }
      for (let j = 0; j < 4; j++) { a = sm[j]!.run(a, j < 2 ? smear : smear * 0.8); b = sm[j + 4]!.run(b, j < 2 ? smear : smear * 0.8); }
      if (this.i++ % 8 === 0) { this.ph += 8 * 0.43 / c.sr; for (let j = 0; j < 4; j++) this.by[j] = (mv * (1 + sine(this.ph * (1 + j * 0.17) + j * 0.25)) - this.at[j]!) / 8; }
      for (let j = 0; j < 8; j++) { const v = ln[j]!.get(j < 4 ? T[j]! + (this.at[j]! += this.by[j]!) : T[j]!); lp[j]! += (v - lp[j]!) * k; o[j] = lp[j]! * g[j]!; }
      const l = o[0]! - o[2]! + o[4]! - o[6]!, r = o[1]! - o[3]! + o[5]! - o[7]!; for (let s = 1; s < 8; s <<= 1) for (let j = 0; j < 8; j++) if (!(j & s)) { const x = o[j]!, y = o[j | s]!; o[j] = x + y; o[j | s] = x - y; }
      for (let j = 0; j < 8; j++) ln[j]!.put(o[j]! * 0.35355339 + (j & 1 ? b : a) * (j & 2 ? -1 : 1)); L[i] = L[i]! * dry + (l * 0.9 + el * early * 0.5) * m; R[i] = R[i]! * dry + (r * 0.9 + er * early * 0.5) * m;
    }
  }
  private at = new Float64Array(4); private by = new Float64Array(4); private i = 0; // how far the drifting lines are stretched
}
/** Dips when another channel plays, and comes back. */
class Duck implements FxUnit {
  t = 1e9; g = 1;
  run(L: Float32Array, R: Float32Array, n: number, p: Params, c: FxCtx) {
    const hits = c.src ? c.hits?.get(c.src) : undefined, len = p.time! * c.sps, pow = 0.6 + p.curve! * 3, k = 1 - Math.exp(-1 / (0.0015 * c.sr)); if (!hits?.length && this.t > len && this.g > 0.9999) return; let j = 0;
    for (let i = 0; i < n; i++) { while (hits && j < hits.length && hits[j]! <= i) { this.t = 0; j++; } const want = this.t < len ? 1 - p.amt! * (1 - Math.pow(this.t / len, pow)) : 1; this.t++; this.g += (want - this.g) * k; L[i]! *= this.g; R[i]! *= this.g; }
  }
}
export const makeFx = (t: FxType, sr: number, kind = 0): FxUnit =>
  t === 'eq' ? new Eq() : t === 'filter' ? new Filter() : t === 'comp' ? new Comp() : t === 'limit' ? new Limit() : t === 'dist' ? new Dist() : t === 'crush' ? new Crush() : t === 'chorus' ? new Chorus(sr) : t === 'delay' ? new Delay(sr) : t === 'flanger' ? new Flanger(sr) : t === 'phaser' ? new Phaser() : t === 'ring' ? new Ring() : t === 'duck' ? new Duck() : kind ? new Space(sr, kind) : new Reverb(sr);
