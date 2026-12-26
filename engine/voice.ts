import { Env, Rng, Svf, TAU, clamp, hz, pulse, read, saw, sine, tri } from './dsp.ts';
import { between, blends, INST } from './defs.ts';
import type { InstType, Multi, Params, Sample, Zone } from './types.ts';

const TL = new Float32Array(128), TR = new Float32Array(128), SPREAD = [0, 0.93, -0.88, 0.58, -0.63, 0.29, -0.33]; // SPREAD: detuning and place of the extra layers, uneven so they don't beat in step
const ARP = [[0], [0, 4, 7], [0, 3, 7], [0, 12], [0, 4, 7, 10], [0, 7]];
const osc = (w: number, p: number, dt: number) => (w === 0 ? saw(p, dt) : w === 1 ? pulse(p, dt, 0.5) : w === 2 ? tri(p) : sine(p));

/** One sounding note. Voices are pooled: start() resets everything, so playing allocates nothing. */
export class Voice {
  alive = false; bus = ''; ch = ''; type: InstType = 'chip'; key = 60; vel = 1; gate = 0; wait = 0; age = 0; live = 0; amp = 1; kill = -1; cs = -1; ce = -1; li = -1; pan = 0; mate = 0; up = 0; // li: which extra layer of the instrument it is, -1 for the first sound; pan and up (semitones) are that layer's; mate: shared by the layers of one note. live: a held preview's id. amp: level outside the note's own strength. kill: samples until another channel cuts it off. cs, ce: the slice it plays
  p!: Params; smp: Sample | undefined; z: Zone | undefined; rng = new Rng();
  private own: Params = {}; private ownType: InstType | '' = ''; private hard: Params | undefined; private soft: Params | undefined; private at = -1; // own: the knobs for a note of this strength, if the instrument has a soft end
  private sr = 44100; private cur = 60; private to = 60; private gl = 0; private n = 0;
  private ph = 0; private p2 = 0; private p3 = 0; private pos = 0; private inc = 1; private lfsr = 1; private last = 0; private e1 = 0; private e2 = 0; private hp = new Float32Array(6);
  private env = new Env(); private f = new Svf(); private f2 = new Svf();

  start(sr: number, bus: string, ch: string, type: InstType, p: Params, key: number, vel: number, gate: number, wait: number, seed: number, from: number, src?: { smp?: Sample | undefined; z?: Zone | undefined; cut?: [number, number] }) {
    Object.assign(this, { alive: true, sr, bus, ch, type, p, key, vel, gate, wait, live: 0, n: 0, age: 0, smp: src?.smp, z: src?.z, cur: from, to: key, gl: 0, amp: 1, kill: -1, cs: src?.cut?.[0] ?? -1, ce: src?.cut?.[1] ?? -1, li: -1, pan: 0, mate: 0, up: 0 });
    this.faded = 0; this.rng.s = seed; this.ph = type === 'sub' ? this.rng.next() : 0; this.p2 = type === 'sub' ? this.rng.next() : 0; this.p3 = type === 'sub' ? this.rng.next() : 0;
    this.lfsr = 0x7fff; this.last = 0; this.f.reset(); this.f2.reset();
    if (from !== key) this.gl = (key - from) / Math.max(1, (p.glide ?? 0) * sr);
    if (type === 'drum') { this.env.on(0.0005, 1, 1, 0.02, sr); return; }
    const z = this.z; // SoundFont times are for a fall of 100 dB, ours for 40 (decay) and 60 (release)
    if (type === 'multi' && z) { this.env.on(Math.max(z.a, p.a ?? 0, 0.001), Math.max(z.d * 0.4, 0.005), z.su, z.r * 0.6 + (p.r ?? 0), sr, z.h); this.pos = 0; return; }
    this.env.on(p.a ?? 0.002, p.d ?? 0.1, p.s ?? 1, p.r ?? 0.05, sr);
    if (this.smp) { const N = this.smp.l.length; if (this.cs >= 0) { this.cur = this.to = p.root ?? 60; this.gl = 0; } this.pos = p.rev ? N * (this.cs >= 0 ? this.ce : p.end ?? 1) - 1 : N * (this.cs >= 0 ? this.cs : p.start ?? 0); }
  }
  /** The knobs for a note of strength vel. moves: the automated ones, which are the same at every strength; now: where they stand. Works them out only when something changed, into an object the voice keeps. */
  blend(type: InstType, hard: Params, soft: Params, vel: number, now: Params, moves: ((k: string) => boolean) | null): Params {
    const o = this.own; if (this.ownType !== type) { for (const k in o) delete o[k]; this.ownType = type; this.hard = undefined; }
    if (!moves && this.hard === hard && this.soft === soft && this.at === vel) return o;
    for (const k in hard) o[k] = now[k]!; for (const d of INST[type].defs) { const s = soft[d.k]; if (s !== undefined && blends(d) && !moves?.(d.k)) o[d.k] = between(d, s, hard[d.k] ?? d.def, vel); }
    this.hard = moves ? undefined : hard; this.soft = soft; this.at = vel; return o;
  }
  slide(key: number, samples: number) { this.to = key; this.gl = (key - this.cur) / Math.max(1, samples); }
  off() { if (this.type === 'drum' || (this.type === 'sample' && !this.p.loop)) return; this.env.off(); }

  /** Ends in a moment, without a click, however long its own tail is. */
  cutOff(wait: number) { if (this.age === 0 && this.wait >= wait) return; if (this.kill < 0 || wait < this.kill) this.kill = wait; }
  render(L: Float32Array, R: Float32Array, n: number) {
    if (this.kill < 0 && !this.pan) { this.sound(L, R, n); return; }
    const len = Math.round(this.sr * 0.004), k = this.kill, a = TL.subarray(0, n), b = TR.subarray(0, n); a.fill(0); b.fill(0); this.sound(a, b, n);
    if (this.pan) { const gl = Math.min(1, 1 - this.pan), gr = Math.min(1, 1 + this.pan); for (let i = 0; i < n; i++) { a[i]! *= gl; b[i]! *= gr; } if (k < 0) { for (let i = 0; i < n; i++) { L[i]! += a[i]!; R[i]! += b[i]!; } return; } }
    for (let i = 0; i < n; i++) { const g = i < k ? 1 : Math.max(0, 1 - (i - k + this.faded) / len); L[i]! += a[i]! * g; R[i]! += b[i]! * g; }
    if (k >= n) this.kill = k - n; else { this.faded += n - k; this.kill = 0; if (this.faded >= len) { this.alive = false; this.faded = 0; } }
  }
  private faded = 0;
  private sound(L: Float32Array, R: Float32Array, n: number) {
    let i = 0;
    if (this.wait) { i = Math.min(n, this.wait); this.wait -= i; if (i === n) return; }
    this.age += n - i;
    switch (this.type) {
      case 'chip': return this.chip(L, R, i, n);
      case 'sub': return this.sub(L, R, i, n);
      case 'fm': return this.fm(L, R, i, n);
      case 'drum': return this.drum(L, R, i, n);
      default: return this.sampler(L, R, i, n);
    }
  }
  /** Per-sample upkeep: glide, gate, envelope. */
  private step(): number {
    if (this.gl) { this.cur += this.gl; if (this.gl > 0 ? this.cur >= this.to : this.cur <= this.to) { this.cur = this.to; this.gl = 0; } }
    if (this.gate > 0 && --this.gate === 0) this.off();
    const e = this.env.next();
    if (this.env.st === 3) this.alive = false;
    this.n++;
    return e;
  }
  private chip(L: Float32Array, R: Float32Array, i: number, n: number) {
    const { p, sr } = this, arp = ARP[p.arp! | 0] ?? ARP[0]!, g = this.vel * this.amp * 0.24;
    this.env.set(p.a!, p.d!, p.s!, p.r!, sr);
    for (; i < n && this.alive; i++) {
      if ((this.n & 15) === 0 || this.gl) { const t = this.n / sr, k = this.cur + arp[Math.floor(t * p.rate!) % arp.length]! + p.vib! * 0.6 * sine(p.vrate! * t) + (p.sweep ? p.sweep * Math.exp(-3 * t / p.swt!) : 0);
        this.inc = Math.min(0.45, hz(k) / sr); this.e1 = clamp(p.duty! + p.pwm! * 0.2 * sine(0.7 * t), 0.04, 0.96); }
      const e = this.step(), dt = this.inc;
      this.ph += dt; const wrap = this.ph >= 1; if (wrap) this.ph -= 1;
      let x: number;
      if (p.wave === 3) { this.p2 += dt * 16; while (this.p2 >= 1) { this.p2 -= 1; const b = (this.lfsr ^ (this.lfsr >> 1)) & 1; this.lfsr = (this.lfsr >> 1) | (b << 14); } x = this.lfsr & 1 ? 0.8 : -0.8; }
      else if (p.wave === 1) x = Math.round(tri(this.ph) * 7.5) / 7.5 * 1.5;
      else if (p.wave === 2) x = saw(this.ph, dt);
      else x = pulse(this.ph, dt, this.e1);
      x *= e * g; L[i]! += x; R[i]! += x;
    }
  }
  private sub(L: Float32Array, R: Float32Array, i: number, n: number) {
    if (this.p.uni) { this.many(L, R, i, n); return; } const { p, sr } = this, g = this.vel * this.amp * 0.3, up = Math.pow(2, p.det! / 1200), o2 = Math.pow(2, Math.round(p.oct!)), w = p.wide!;
    this.env.set(p.a!, p.d!, p.s!, p.r!, sr);
    for (; i < n && this.alive; i++) {
      if ((this.n & 15) === 0) {
        const c = p.cut! * Math.pow(2, p.env! * this.vel * Math.exp(-4.6 * this.n / sr / p.fd!) + (this.cur - 60) / 12 * p.track!);
        this.f.set(c, p.res!, sr); this.f2.set(c, p.res!, sr); this.inc = hz(this.cur) / sr;
      }
      const e = this.step(), d = this.inc, d2 = Math.min(0.45, d * o2 * up), d3 = Math.min(0.45, d * o2 / up);
      this.ph += Math.min(0.45, d); if (this.ph >= 1) this.ph -= 1; this.p2 += d2; if (this.p2 >= 1) this.p2 -= 1; this.p3 += d3; if (this.p3 >= 1) this.p3 -= 1;
      const a = osc(p.w1!, this.ph, d) * (1 - p.mix!), b = osc(p.w2!, this.p2, d2) * p.mix! * 0.75, c = osc(p.w2!, this.p3, d3) * p.mix! * 0.75, z = p.noise ? this.rng.bi() * p.noise * 0.7 : 0;
      const l = this.f.run(a + z + b * (1 + w) + c * (1 - w)), r = this.f2.run(a + z + b * (1 - w) + c * (1 + w));
      L[i]! += l * e * g; R[i]! += r * e * g;
    }
  }
  /** The same synth with oscillator 2 as five or seven layers across the width. */
  private many(L: Float32Array, R: Float32Array, i: number, n: number) {
    const { p, sr, us } = this, m = p.uni! > 1.5 ? 7 : 5, g = this.vel * this.amp * 0.3, o2 = Math.pow(2, Math.round(p.oct!)), w = p.wide!, k2 = p.mix! * 1.5 / Math.sqrt(m) * 0.9, k1 = 1 - p.mix!; this.env.set(p.a!, p.d!, p.s!, p.r!, sr);
    if (this.n === 0) for (let j = 0; j < 7; j++) us[j] = this.rng.next(); for (let j = 0; j < m; j++) { ur[j] = o2 * Math.pow(2, p.det! * 1.4 * SPREAD[j]! / 1200); const q = clamp(SPREAD[j]! * w, -1, 1); ul[j] = Math.cos((q + 1) * Math.PI / 4) * 1.414 * k2; uh[j] = Math.sin((q + 1) * Math.PI / 4) * 1.414 * k2; }
    for (; i < n && this.alive; i++) {
      if ((this.n & 15) === 0) { const c = p.cut! * Math.pow(2, p.env! * this.vel * Math.exp(-4.6 * this.n / sr / p.fd!) + (this.cur - 60) / 12 * p.track!); this.f.set(c, p.res!, sr); this.f2.set(c, p.res!, sr); this.inc = hz(this.cur) / sr; }
      const e = this.step(), d = this.inc; this.ph += Math.min(0.45, d); if (this.ph >= 1) this.ph -= 1; const a = osc(p.w1!, this.ph, d) * k1 + (p.noise ? this.rng.bi() * p.noise * 0.7 : 0); let l = a, r = a;
      for (let j = 0; j < m; j++) { const dt = Math.min(0.45, d * ur[j]!); let q = us[j]! + dt; if (q >= 1) q -= 1; us[j] = q; const x = osc(p.w2!, q, dt); l += x * ul[j]!; r += x * uh[j]!; }
      L[i]! += this.f.run(l) * e * g; R[i]! += this.f2.run(r) * e * g;
    }
  }
  private us = new Float64Array(7);
  private fm(L: Float32Array, R: Float32Array, i: number, n: number) {
    const { p, sr } = this, g = this.vel * this.amp * 0.3, sh = Math.pow(2, p.fine! / 1200);
    this.env.set(p.a!, p.d!, p.s!, p.r!, sr);
    for (; i < n && this.alive; i++) {
      if ((this.n & 15) === 0) { this.inc = hz(this.cur) / sr; this.e1 = p.index! * (0.4 + 0.6 * this.vel) * (p.ik! + (1 - p.ik!) * Math.exp(-4.6 * this.n / sr / p.id!)) / Math.max(1, this.inc * 60) / TAU; }
      const e = this.step(), d = this.inc, ix = this.e1;
      this.p3 += d * p.ratio!; this.p3 -= Math.floor(this.p3); this.ph += d; this.ph -= Math.floor(this.ph); this.p2 += d * sh; this.p2 -= Math.floor(this.p2);
      this.last = sine(this.p3 + this.last * p.fb! * 0.38);
      L[i]! += sine(this.ph + ix * this.last) * e * g; R[i]! += sine(this.p2 + ix * this.last) * e * g;
    }
  }
  private drum(L: Float32Array, R: Float32Array, i: number, n: number) {
    const { p, sr } = this, kind = p.kind! | 0, tr = Math.pow(2, (p.tune! + this.key - 60) / 12), g = this.vel * this.amp * 0.75, dec = p.decay! * (kind === 2 ? 0.35 : kind === 0 ? 1.2 : 0.8), dr = 1 + p.drive! * 9, nd = dr > 1.01 ? 1 / Math.tanh(dr) : 1;
    if (this.n === 0) { this.f.set((kind === 2 ? 6000 + p.tone! * 5000 : kind === 3 ? 900 + p.tone! * 1600 : 1200 + p.tone! * 3500) * Math.sqrt(tr), kind === 3 ? 0.6 : 0.1, sr); this.e1 = 1; this.e2 = Math.exp(-4.6 / dec / sr); this.hp.fill(0); }
    for (; i < n; i++) {
      const t = this.n++ / sr, e = (this.e1 *= this.e2) * Math.min(1, t * 2000);
      if ((this.n & 15) === 1) { this.inc = Math.exp(-t * (kind === 0 ? 42 : kind === 4 ? 18 : 60)); this.last = Math.exp(-t * (kind === 2 ? 200 : kind === 1 ? 22 : 350)); }
      if (e < 0.0003 && t > 0.01) { this.alive = false; return; }
      let x = 0;
      if (kind === 0 || kind === 4) {
        const f = (kind === 0 ? 46 : 105) * tr * (1 + (kind === 0 ? 7 : 1.6) * p.punch! * this.inc);
        this.ph += f / sr; x = sine(this.ph) * e; if (t < 0.02) x += this.rng.bi() * p.tone! * 0.35 * this.last;
      } else if (kind === 1) {
        this.ph += 185 * tr * (1 + p.punch! * this.inc) / sr; this.f.run(this.rng.bi());
        x = sine(this.ph) * this.last * (1.1 - p.tone!) * 0.8 + this.f.high * e * (0.35 + p.tone! * 0.5);
      } else if (kind === 2) {
        let m = 0; for (let h = 0; h < 6; h++) { let q = this.hp[h]! + 540 * tr * HAT[h]! / sr; if (q >= 1) q -= Math.floor(q); this.hp[h] = q; m += q < 0.5 ? 1 : -1; }
        this.f.run(m / 6 * 0.8 + this.rng.bi() * 0.5); x = this.f.high * e * (0.5 + p.punch! * this.last) * 0.8;
      } else {
        const b = t < 0.033 ? Math.exp(-(t % 0.011) * 260) : Math.exp(-4.6 * (t - 0.033) / dec); this.f.run(this.rng.bi()); x = this.f.band * b * (0.9 + p.punch!) * 0.9; if (t > 0.033 && b < 0.0003) { this.alive = false; return; }
      }
      if (dr > 1.01) x = Math.tanh(x * dr) * nd * (1 - p.drive! * 0.3);
      L[i]! += x * g; R[i]! += x * g;
    }
  }
  private sampler(L: Float32Array, R: Float32Array, i: number, n: number) {
    const s = this.smp, { p, sr, z } = this;
    if (!s) { this.alive = false; return; }
    const N = s.l.length, multi = this.type === 'multi' && z, a = multi ? 0 : N * (this.cs >= 0 ? this.cs : p.start!), b = multi ? N : Math.max(a + 32, N * (this.cs >= 0 ? this.ce : p.end!)), sl = s.l, sR = s.r ?? s.l;
    let mode = 0, ls = a, le = b;
    if (multi) { mode = z.loop && z.le > z.ls + 4 ? z.loop : 0; ls = z.ls; le = z.le; } else mode = p.loop === 2 ? 1 : 0;
    const cut = Math.min(multi ? z.cut : 20000, p.cut!), flt = cut < 19000 || !!(multi && z.m?.cut && z.cut < 19000), back = !multi && p.rev, g = this.vel * this.amp * (multi ? z.gain : 0.8), pan = multi ? z.pan : 0, gl = g * Math.min(1, 1 - pan), gr = g * Math.min(1, 1 + pan);
    if (flt) { this.f.set(cut, multi ? z.res : 0, sr); this.f2.set(cut, multi ? z.res : 0, sr); }
    if (!multi) this.env.set(p.a!, p.d!, p.s!, p.r!, sr);
    for (; i < n && this.alive; i++) {
      if ((this.n & 15) === 0) {
        const t = this.n / sr, mod = multi && z.m ? modEnv(z.m, t) : 0;
        if (mod && z!.m!.cut) { const c = Math.min(20000, cut * Math.pow(2, mod * z!.m!.cut / 12)); this.f.set(c, z!.res, sr); this.f2.set(c, z!.res, sr); }
        const k = multi ? (this.cur - z.root) * z.scale + z.tune + p.tune! + p.vib! * 0.4 * sine(5.3 * this.n / sr) * Math.min(1, t / 0.4) + (z.m ? mod * z.m.pitch : 0) + (z.v && t > z.v.d ? z.v.depth * sine(z.v.hz * (t - z.v.d)) : 0) : this.cur - p.root! + p.tune!;
        this.inc = Math.pow(2, k / 12) * s.sr / sr;
      }
      const e = this.step(); let q = this.pos, x = read(sl, q), y = sl === sR ? x : read(sR, q);
      if (flt) { x = this.f.run(x); y = sl === sR ? x : this.f2.run(y); }
      L[i]! += x * e * gl; R[i]! += y * e * gr;
      q += back ? -this.inc : this.inc;
      const lp = mode === 1 || (mode === 3 && this.env.st < 2);
      if (back) { if (q < a) { if (lp) q += b - a; else this.alive = false; } }
      else if (lp) { if (q >= le) q -= (le - ls) * Math.ceil((q - le + 1e-9) / (le - ls)); }
      else if (q >= b) this.alive = false;
      this.pos = q;
    }
  }
}
const ur = new Float64Array(7), ul = new Float64Array(7), uh = new Float64Array(7); // worked out once a block, shared by all voices
const modEnv = (m: NonNullable<Zone['m']>, t: number) => { t -= m.d; if (t < 0) return 0; if (t < m.a) return t / m.a; t -= m.a + m.h; return t < 0 ? 1 : Math.max(m.s, 1 - t / m.dc); };
const HAT = [1, 1.342, 1.2312, 1.6532, 1.9523, 2.1523];
export const zonesFor = (m: Multi, key: number, vel: number) => m.zones.filter(z => key >= z.kl && key <= z.kh && vel * 127 >= z.vl && vel * 127 <= z.vh + 0.999);
