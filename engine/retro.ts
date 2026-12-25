// The retro sound maker: 32 steps, each with a key, a volume, a wave and an effect, played like the sound chip of a small console.
import { Rng, Svf, clamp, hz, pulse, saw, tri } from './dsp.ts';
import type { Fx } from './types.ts';

export interface Step { k: number; v: number; w: number; e: number } // key LOW..HIGH, volume 0..7, a WAVES and an EFFECTS number
export interface Retro { mode: 'retro'; kind: string; seed: number; steps: Step[]; speed: number; tone: number; loop: [number, number] | null; times: number; endless: boolean; spread: number; count: number; fx?: Fx[]; loud?: number } // fx and loud: as in sfx.ts
export const LOW = 36, HIGH = 96, STEPS = 32, TICK = 1 / 120; // speed: how many ticks a step lasts
export const WAVES = ['Triangle', 'Tilted saw', 'Saw', 'Square', 'Pulse', 'Organ', 'Noise', 'Phaser'] as const;
export const EFFECTS = ['None', 'Slide', 'Vibrato', 'Drop', 'Fade in', 'Fade out', 'Fast arpeggio', 'Slow arpeggio'] as const;
/** Console character: bits of depth (0: untouched), sample rate, and what the little speaker lets through. */
export const TONES: { name: string; about: string; bits: number; rate: number; low: number; high: number; drive: number }[] = [
  { name: 'Clean', about: 'As drawn', bits: 0, rate: 44100, low: 20, high: 18000, drive: 0 }, { name: '8-bit', about: 'A fantasy console', bits: 7, rate: 22050, low: 30, high: 11000, drive: 0 }, { name: '4-bit', about: 'Sixteen levels, a home computer', bits: 4, rate: 16000, low: 40, high: 8000, drive: 0.2 },
  { name: 'Handheld', about: 'Thin, through a tiny speaker', bits: 5, rate: 18000, low: 420, high: 5200, drive: 0.7 }, { name: 'Crunchy', about: 'Broken, loud, low resolution', bits: 3, rate: 7000, low: 60, high: 9000, drive: 1.6 }];
const silent = (): Step => ({ k: 60, v: 0, w: 3, e: 0 });
export const blank = (o: Partial<Retro> = {}): Retro => ({ mode: 'retro', kind: '', seed: 1, steps: Array.from({ length: STEPS }, silent), speed: 6, tone: 1, loop: null, times: 2, endless: false, spread: 30, count: 1, ...o });
/** The step after the last one that sounds. */
export const lastStep = (p: Retro) => { let n = STEPS; while (n > 1 && !p.steps[n - 1]!.v) n--; return n; };
/** The order in which steps are played, with the loop written out. */
export function order(p: Retro): number[] { const n = lastStep(p), all = Array.from({ length: n }, (_, i) => i), l = p.loop; if (!l || l[0] >= n) return all; const b = Math.min(n, l[1]), part = all.slice(l[0], b); return p.endless ? part : [...all.slice(0, l[0]), ...Array.from({ length: p.times }, () => part).flat(), ...all.slice(b)]; }

function osc(w: number, ph: number, dt: number, slow: number): number {
  switch (w) {
    case 0: return tri(ph) * 0.95;
    case 1: return (ph < 0.875 ? ph / 0.875 * 2 - 1 : (1 - ph) / 0.125 * 2 - 1) * 0.75;
    case 2: return saw(ph, dt) * 0.6;
    case 3: return pulse(ph, dt, 0.5) * 0.45;
    case 4: return pulse(ph, dt, 0.31) * 0.45;
    case 5: { const h = ph * 2 - Math.floor(ph * 2); return tri(ph) * 0.45 + tri(h) * 0.35; }
    default: return tri(ph) * 0.5 + tri(slow) * 0.45; // phaser: a second voice, slightly slower
  }
}
export function renderRetro(p: Retro, sr = 44100): Float32Array {
  const list = order(p), D = p.speed * TICK, per = D * sr, rounds = p.endless ? 2 : 1, N = Math.max(256, Math.min(sr * 12, Math.round(list.length * per))), T = TONES[p.tone] ?? TONES[0]!, o = new Float32Array(N), r = new Rng(p.seed * 911 + 5), mix = p.endless ? Math.min(Math.floor(sr * 0.008), N >> 1) : 0; // an endless sound runs on past its end, and that is blended into its start
  let ph = 0, slow = 0, vol = 0, held = 0, nz = 0, npos = 0, count = 1, out = 0; const lo = new Svf(), hi = new Svf(), dark = new Svf(); lo.set(T.high, 0, sr); hi.set(T.low, 0, sr); const q = Math.pow(2, T.bits - 1), glide = 1 - Math.exp(-1 / (0.0012 * sr));
  for (let j = 0; j < N * rounds + mix; j++) {
    const i = j % N, at = i / per, s = Math.min(list.length - 1, Math.floor(at)), u = at - s, now = p.steps[list[s]!]!, t = j / sr; let k = now.k, v = now.v / 7, f = 1;
    const was = p.steps[list[s ? s - 1 : p.endless ? list.length - 1 : 0]!]!;
    if (now.e === 1) { if (was.v) k = was.k + (now.k - was.k) * u; v = (was.v + (now.v - was.v) * u) / 7; } else if (now.e === 2) k += Math.sin(t * 47) * 0.35; else if (now.e === 3) f = 1 - u; else if (now.e === 4) v *= u; else if (now.e === 5) v *= 1 - u;
    else if (now.e > 5) { const g = list[s]! & ~3, beat = (now.e === 6 ? 4 : 8) * (p.speed > 8 ? 1 : 0.5) * TICK, a = p.steps[g + Math.floor(t / beat) % 4]!; if (a.v) k = a.k; }
    const hzNow = Math.min(sr * 0.45, hz(k) * f), dt = hzNow / sr; vol += (v - vol) * glide; ph += dt; ph -= Math.floor(ph); slow += dt * 0.992; slow -= Math.floor(slow);
    let x: number; if (now.w === 6) { npos += dt * 14; if (npos >= 1) { npos -= Math.floor(npos); nz = r.bi(); } if ((i & 31) === 0) dark.set(Math.min(sr * 0.45, hzNow * 9), 0, sr); x = dark.run(nz) * 0.95; } else x = osc(now.w, ph, dt, slow);
    x *= vol; if (T.drive) x = Math.tanh(x * (1 + T.drive * 2)); if (T.bits) { count += T.rate / sr; if (count >= 1) { count -= 1; held = Math.round(x * q) / q; } x = held; }
    lo.run(x); hi.run(lo.low); out = T.low > 20 ? hi.high : lo.low; if (j >= N * 2) { const g = i / mix; o[i] = out * (1 - g) + o[i]! * g; } else o[i] = out;
  }
  return o;
}

type Draw = (r: Rng, s: Step[], p: Retro) => void;
const pick = <T,>(r: Rng, l: readonly T[]) => l[Math.floor(r.next() * l.length)]!, int = (r: Rng, a: number, b: number) => a + Math.floor(r.next() * (b - a + 1)), fade = (i: number, n: number, top = 6) => Math.max(1, Math.round(top * (1 - i / n)));
export const RETRO: Record<string, Draw> = {
  Coin: (r, s, p) => { const k = int(r, 74, 84), up = pick(r, [4, 5, 7, 12]), w = pick(r, [3, 4, 5, 0]), a = int(r, 1, 2), n = int(r, 6, 10); p.speed = int(r, 4, 6); for (let i = 0; i < n; i++) s[i] = { k: i < a ? k : k + up, v: fade(Math.max(0, i - a), n - a), w, e: i === n - 1 ? 5 : 0 }; },
  Jump: (r, s, p) => { const k = int(r, 48, 62), n = int(r, 6, 11), by = r.next() * 1.4 + 1.2, w = pick(r, [3, 4, 0, 5]); p.speed = int(r, 2, 4); for (let i = 0; i < n; i++) s[i] = { k: Math.round(k + i * by), v: fade(i, n * 1.4), w, e: i ? 1 : 0 }; },
  Hurt: (r, s, p) => { const k = int(r, 58, 72), n = int(r, 5, 9), w = pick(r, [2, 3, 7]); p.speed = int(r, 3, 5); for (let i = 0; i < n; i++) s[i] = { k: Math.max(LOW, k - i * int(r, 2, 4)), v: fade(i, n * 1.2), w: i < 2 && r.next() < 0.6 ? 6 : w, e: i === n - 1 ? 3 : i % 2 ? 1 : 0 }; },
  'Power-up': (r, s, p) => { const k = int(r, 55, 65), ch = pick(r, [[0, 4, 7, 12], [0, 3, 7, 12], [0, 5, 7, 12], [0, 4, 9, 14]]), n = int(r, 10, 18), w = pick(r, [3, 4, 5]); p.speed = int(r, 4, 6); for (let i = 0; i < n; i++) s[i] = { k: Math.min(HIGH, k + ch[i % 4]! + 12 * Math.floor(i / 8) + (i % 8 > 3 ? 5 : 0)), v: 5, w, e: i > n - 4 ? 5 : 0 }; },
  Laser: (r, s, p) => { const k = int(r, 84, 96), n = int(r, 5, 12), w = pick(r, [2, 3, 7, 1]), by = int(r, 3, 6); p.speed = int(r, 1, 3); for (let i = 0; i < n; i++) s[i] = { k: Math.max(LOW, k - i * by), v: fade(i, n * 1.3), w, e: i ? 1 : 0 }; },
  Explosion: (r, s, p) => { const n = int(r, 14, 26), k = int(r, 58, 72); p.speed = int(r, 4, 7); p.tone = pick(r, [1, 2, 4]); for (let i = 0; i < n; i++) s[i] = { k: Math.max(LOW, Math.round(k - i * 1.3 + r.bi() * 6)), v: fade(i, n, 7), w: i % 5 === 1 && i < 8 ? 2 : 6, e: i === n - 1 ? 5 : 0 }; },
  Blip: (r, s, p) => { const k = int(r, 66, 90), n = int(r, 1, 3), w = pick(r, [3, 4, 0, 5]); p.speed = int(r, 2, 4) + [3, 1, 0][n - 1]!; for (let i = 0; i < n; i++) s[i] = { k: k + i * pick(r, [0, 5, 7]), v: 5, w, e: i === n - 1 ? 5 : 0 }; },
  Door: (r, s, p) => { const up = r.next() < 0.5, n = int(r, 6, 10), k = int(r, 40, 48); p.speed = int(r, 4, 7); for (let i = 0; i < n; i++) s[i] = { k: Math.max(LOW, k + (up ? i : -i)), v: 4 + (i % 2), w: i % 2 ? 6 : 2, e: 0 }; s[n] = { k: LOW + 2, v: 7, w: 6, e: 5 }; s[n + 1] = { k: LOW, v: 4, w: 0, e: 3 }; },
  Alarm: (r, s, p) => { const k = int(r, 68, 80), by = pick(r, [3, 4, 5, 7]), w = pick(r, [3, 4, 2]), half = pick(r, [2, 4]); p.speed = int(r, 6, 10); for (let i = 0; i < half * 2; i++) s[i] = { k: i < half ? k : k - by, v: 5, w, e: 0 }; p.loop = [0, half * 2]; p.times = 3; },
  Engine: (r, s, p) => { const k = int(r, 36, 44), w = pick(r, [1, 2, 7]); p.speed = int(r, 3, 6); for (let i = 0; i < 8; i++) s[i] = { k: k + (i % 4 === 0 ? 2 : i % 2), v: i % 2 ? 4 : 6, w: i % 4 === 3 ? 6 : w, e: i % 2 ? 1 : 2 }; p.loop = [0, 8]; p.endless = true; },
  Teleport: (r, s, p) => { const k = int(r, 50, 62), n = int(r, 14, 24), w = pick(r, [7, 0, 5]); p.speed = int(r, 2, 4); for (let i = 0; i < n; i++) s[i] = { k: Math.min(HIGH, Math.round(k + i * 0.8 + (i % 3) * 7)), v: Math.max(1, Math.round(6 * Math.sin(Math.PI * (i + 1) / (n + 1)))), w, e: i % 4 === 3 ? 2 : 0 }; },
  Tune: (r, s, p) => { const k = int(r, 57, 69), sc = pick(r, [[0, 2, 4, 7, 9, 12], [0, 3, 5, 7, 10, 12]]), w = pick(r, [3, 4, 5, 0]); p.speed = int(r, 9, 14); let j = int(r, 0, 5); for (let i = 0; i < 16; i++) { j = clamp(j + int(r, -2, 2), 0, 5); s[i] = i % 4 === 3 && r.next() < 0.5 ? { ...s[i - 1]!, v: 2, e: 5 } : { k: k + sc[j]!, v: 5, w, e: r.next() < 0.2 ? 2 : 0 }; } s[15] = { k, v: 5, w, e: 5 }; },
};
export function rollRetro(kind: string, seed: number): Retro { const p = blank({ kind, seed }), r = new Rng(seed * 7919 + 11); RETRO[kind]?.(r, p.steps, p); return p; }
/** A relative: a few steps, the speed or the waves differ. */
export function mutateRetro(p: Retro): Retro {
  const r = new Rng(p.seed * 53 + 29), n = lastStep(p), move = int(r, -3, 3), swap = r.next() < 0.3 ? pick(r, [0, 1, 2, 3, 4, 5, 7]) : -1, main = p.steps[0]!.w;
  return { ...p, seed: p.seed + 1, speed: clamp(p.speed + (r.next() < 0.4 ? int(r, -1, 1) : 0), 1, 60), steps: p.steps.map((s, i) => (i >= n || !s.v ? s : { k: clamp(s.k + move + (r.next() < 0.18 ? int(r, -5, 5) : 0), LOW, HIGH), v: r.next() < 0.15 ? clamp(s.v + int(r, -1, 1), 1, 7) : s.v, w: swap >= 0 && s.w === main && s.w !== 6 ? swap : s.w, e: r.next() < 0.06 ? int(r, 0, 5) : s.e })) };
}
/** Variation i: the same steps, a little higher or lower, faster or slower. The first is the sound itself. */
export function varyRetro(p: Retro, i: number): Retro { if (!i) return p; const r = new Rng(p.seed * 89 + i * 1009), a = p.spread / 100, by = r.bi() * a * 4; return { ...p, seed: p.seed * 127 + i, speed: p.endless ? p.speed : p.speed * (1 + r.bi() * a * 0.25), steps: p.steps.map(s => (s.v ? { ...s, k: s.k + by + (s.w === 6 ? r.bi() * a * 5 : 0) } : s)) }; }
