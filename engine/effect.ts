// A sound effect of either sort: layers (sfx.ts) or a retro grid (retro.ts). Whatever works on both goes through here.
import { Rng, clamp } from './dsp.ts';
import { makeFx, type FxCtx } from './fx.ts';
import { match, peakOf } from './loud.ts';
import { STEPS, mutateRetro, renderRetro, rollRetro, varyRetro, type Retro } from './retro.ts';
import { ROLES, finish, nudge, roll, vary, type Layer, type Patch } from './sfx.ts';
import type { Fx, Multi, Sample } from './types.ts';

export type Effect = Patch | Retro;
export const isRetro = (p: Effect): p is Retro => 'mode' in p && p.mode === 'retro';
/** New sounds are brought to one loudness, so the sounds of a game sit together. */
export const LOUD = -16;
export const newKind = (retro: boolean, kind: string, seed: number): Effect => ({ ...(retro ? rollRetro(kind, seed) : roll(kind, seed)), loud: LOUD });
export const relative = (p: Effect): Effect => (isRetro(p) ? mutateRetro(p) : nudge(p));
export const variant = (p: Effect, i: number): Effect => (isRetro(p) ? varyRetro(p, i) : vary(p, i));
/** What a variation is called: a number, or its job in an interface set. */
export const partName = (p: Effect, i: number): string => (!isRetro(p) && p.set ? ROLES[i % ROLES.length]! : String(i + 1));
export const silent = (p: Effect) => (isRetro(p) ? !p.steps.some(s => s.v) : !p.layers.some(l => l.on));
/** Seconds a seamless loop lasts are its whole file; anything else is played once. */
export const endless = (p: Effect) => (isRetro(p) ? p.endless && !!p.loop : !!p.loop);

/** Runs a finished mono sound through a chain of effects, as long as its tail needs. A loop goes round until its tail is in it. */
function chain(s: Sample, fxs: Fx[], loop: boolean): Sample {
  const on = fxs.filter(f => f.on); if (!on.length) return s; const { sr } = s, units = on.map(f => makeFx(f.type, sr, f.p.kind)), c: FxCtx = { sr, sps: sr / 8, pos: 0 }, n = s.l.length, skip = loop ? Math.max(1, Math.ceil(5 * sr / n)) * n : 0, max = loop ? n : Math.min(n + 6 * sr, 16 * sr), L = new Float32Array(max), R = new Float32Array(max), x = new Float32Array(128), y = new Float32Array(128); let last = n;
  for (let i = 0; i < skip + max; i += 128) {
    for (let j = 0; j < 128; j++) { const q = loop ? (i + j) % n : i + j; x[j] = s.l[q] ?? 0; y[j] = s.r ? s.r[q] ?? 0 : x[j]!; } c.pos = i / c.sps; on.forEach((f, k) => units[k]!.run(x, y, 128, f.p, c));
    for (let j = 0; j < 128; j++) { const q = i + j - skip; if (q < 0 || q >= max) continue; L[q] = x[j]!; R[q] = y[j]!; if (Math.abs(x[j]!) > 1e-3 || Math.abs(y[j]!) > 1e-3) last = Math.max(last, q); } if (!loop && i > last + sr) break;
  }
  const len = loop ? n : Math.min(max, last + 400), o: Sample = { sr, l: L.slice(0, len), r: R.slice(0, len) }, pk = peakOf(o); if (pk < 1e-5) return o; for (const a of [o.l, o.r!]) for (let i = 0; i < len; i++) a[i]! *= 0.891 / pk * (loop ? 1 : Math.min(1, (len - i) / 400)); if (o.l.every((v, i) => Math.abs(v - o.r![i]!) < 1e-5)) delete o.r; return o;
}
function plain(p: Retro, sr: number): Sample {
  const o = renderRetro(p, sr); let hi = 0; for (const x of o) hi = Math.max(hi, Math.abs(x)); if (hi < 1e-5) return { sr, l: o.slice(0, 256) }; for (let i = 0; i < o.length; i++) o[i] = o[i]! / hi * 0.891; if (endless(p)) return { sr, l: o };
  let n = o.length; while (n > 512 && Math.abs(o[n - 1]!) < 0.0012) n--; n = Math.min(o.length, n + 200); const l = o.slice(0, n), f = Math.min(200, n); for (let i = 0; i < f; i++) l[n - 1 - i]! *= i / f; return { sr, l };
}
export function sound(p: Effect, bank: Map<string, Sample>, sr = 44100, multis?: Map<string, Multi>): Sample { let s = isRetro(p) ? plain(p, sr) : finish(p, bank, sr, multis); if (p.fx?.length && peakOf(s) > 1e-4) s = chain(s, p.fx, endless(p)); return p.loud === undefined ? s : match(s, p.loud); }

/** A child of one or two sounds: each part comes from either parent, and then strays a little. amount: 0..1. */
export function breed(a: Effect, b: Effect | null, seed: number, amount: number): Effect {
  const r = new Rng(seed * 7717 + 3), two = b && isRetro(a) === isRetro(b) ? b : a, coin = <T,>(x: T, y: T) => (r.next() < 0.5 ? x : y), mix = (x: number, y: number) => { const u = r.next() < 0.4 ? r.next() : Math.round(r.next()); return x + (y - x) * u; };
  if (isRetro(a) && isRetro(two)) { const o = two, cut = Math.floor(r.next() * STEPS / 4) * 4; let c: Retro = { ...a, speed: coin(a.speed, o.speed), tone: coin(a.tone, o.tone), seed: seed, steps: a.steps.map((s, i) => (i < cut ? s : o.steps[i]!)) }; if (o !== a && r.next() < 0.5) c.steps = c.steps.map((s, i) => ({ ...s, w: o.steps[i]!.v ? o.steps[i]!.w : s.w })); for (let i = 0; i < 1 + Math.round(amount * 3); i++) c = mutateRetro({ ...c, seed: seed + i * 101 }); return { ...c, seed, count: a.count, spread: a.spread }; }
  const p = a as Patch, q = two as Patch, stray = (v: number, d: number, lo = 0, hi = 100) => clamp(v + r.bi() * d * amount * (r.next() < 0.3 ? 2 : 1), lo, hi), n = Math.max(p.layers.length, q.layers.length);
  const layers = Array.from({ length: n }, (_, i): Layer | undefined => { const x = p.layers[i], y = q.layers[i]; if (!x || !y) return r.next() < 0.6 ? x ?? y : undefined; const c = coin(x, y); return x.type === y.type && x.type !== 'synth' ? { ...c, level: mix(x.level, y.level), pitch: mix(x.pitch, y.pitch), cut: mix(x.cut, y.cut), decay: mix(x.decay, y.decay), drop: mix(x.drop, y.drop), delay: mix(x.delay, y.delay) } : c; }).filter((l): l is Layer => !!l);
  return { ...p, seed, loop: p.loop, fx: coin(p.fx, q.fx), shape: p.shape.map((v, i) => { const m = mix(v, q.shape[i]!); return m || r.next() < amount * 0.2 ? Math.round(stray(m, 22)) : 0; }), layers: layers.map((l, i) => ({ ...l, id: `${l.id}${i}`, level: Math.round(stray(l.level, 28, 5)), pitch: Math.round(stray(l.pitch, l.type === 'synth' ? 5 : 8, -36, 36)), cut: l.type === 'synth' ? l.cut : Math.round(stray(l.cut, 25)), decay: Math.round(stray(l.decay, l.decay * 0.5, 10, 300)), drop: Math.round(l.type === 'synth' ? l.drop : stray(l.drop, 9, -36, 48)), delay: l.delay ? stray(l.delay, l.delay * 0.6, 0, 1) : 0, ...(l.type === 'tone' && r.next() < amount * 0.2 ? { wave: Math.floor(r.next() * 4) } : {}), ...(l.rate ? { rate: stray(l.rate, l.rate * 0.5, 0.5, 200) } : {}) })) } as Patch;
}
