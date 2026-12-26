// Turns recordings of a plugin, one per key, into an instrument that plays without it: a loop where the sound holds on, a fade where it was let go.
import { loudest, peakOf } from './loud.ts';
import type { Multi, Sample, Zone } from './types.ts';

/** One key, pressed at the start and held as long as all the others. */
export interface Take { key: number; vel: number; s: Sample }
export interface Plan { lo: number; hi: number; step: number; hold: number; tail: number; vels: number[]; kit?: boolean; still?: number; once?: boolean } // still: from this second on the sound is known to stay the same, so the loop goes there. once: it is known to have no loop. hold and tail in seconds. vels: how hard, softest first. kit: every key is a sound of its own
export const keysOf = (p: Plan) => { const l: number[] = []; for (let k = p.lo; k <= p.hi; k += p.kit ? 1 : p.step) l.push(k); return l; };
export const RATE = 44100;

const rms = (s: Sample, a: number, b: number) => { a = Math.max(0, a | 0); b = Math.min(s.l.length, b | 0); let e = 0; for (let i = a; i < b; i++) e += s.l[i]! ** 2 + (s.r ?? s.l)[i]! ** 2; return Math.sqrt(e / 2 / Math.max(1, b - a)); };
/** How long it takes to fall to a thousandth once the key is let go, from a key that was held for hold seconds. */
export function releaseOf(s: Sample, hold: number): number {
  const w = Math.round(s.sr * 0.01), at = Math.round(hold * s.sr), top = rms(s, at - 3 * w, at); if (top < 1e-5) return 0.05;
  let last = at; for (let i = at; i + w <= s.l.length; i += w) if (rms(s, i, i + w) > top * 0.03) last = i + w; // to -30 dB, then twice that
  return Math.min(12, Math.max(0.03, (last - at) / s.sr * 2));
}
/** Whether a sound holds on while the key is down. Two detuned voices swell and fade, so it is the loudest moments that count. */
export function holdsOn(s: Sample, hold: number): boolean {
  if (hold < 0.8) return false; const w = Math.round(s.sr * 0.05), top = (a: number, b: number) => { let m = 0; for (let i = Math.floor(a * hold * s.sr); i + w <= b * hold * s.sr; i += w) m = Math.max(m, rms(s, i, i + w)); return m; }, early = top(0.4, 0.7), late = top(0.7, 1); return late > 1e-4 && late > early * 0.7 && late > top(0, 0.4) * 0.05;
}
/** Where a held sound can go round, so that the step back is the least noticeable. */
export function loopOf(s: Sample, hold: number, still?: number): { ls: number; le: number } {
  const sr = s.sr, end = Math.min(s.l.length, Math.floor(hold * sr)) - 64, w = Math.round(sr * 0.04);
  const m = new Float32Array(s.l.length); for (let i = 0; i < m.length; i++) m[i] = s.l[i]! + (s.r ? s.r[i]! : 0);
  const score = (q: number, by: number) => { let xy = 0, xx = 1e-12, yy = 1e-12; for (let i = 0; i < w; i += by) { const x = m[end - w + i]!, y = m[q - w + i]!; xy += x * y; xx += x * x; yy += y * y; } return xy / Math.sqrt(xx * yy) - 0.15 * Math.abs(Math.log(yy / xx)); };
  let best = -9, ls = 0; const from = still === undefined ? Math.floor(sr * hold * 0.3) : Math.floor(sr * (still + 0.22)), to = still === undefined ? Math.floor(sr * hold * 0.7) : end - Math.floor(sr * 0.4); for (let q = from; q < to; q += 3) { const c = score(q, 8); if (c > best) { best = c; ls = q; } }
  const near = ls; best = -9; for (let q = Math.max(w, near - 4); q <= near + 4; q++) { const c = score(q, 1); if (c > best) { best = c; ls = q; } } return { ls, le: end };
}
/** Blends the end of the loop into what comes before its start, so that going round is smooth. */
function smooth(x: Float32Array, ls: number, le: number, n: number, alike: number) { n = Math.min(n, ls, le - ls); for (let i = 0; i < n; i++) { const t = (i + 1) / n, a = 1 - t, k = alike > 0.7 ? 1 : 1 / Math.sqrt(a * a + t * t); x[le - n + i] = (x[le - n + i]! * a + x[ls - n + i]! * t) * k; } for (let i = 0; le + i < x.length && i < 32; i++) x[le + i] = x[ls + i]!; }
const LOUD = -17, HIT = -14; // a channel at its usual volume takes 4 dB off; then it is about as loud as the ready-made instruments

/** The instrument. release: from releaseOf. */
export function capture(name: string, takes: Take[], plan: Plan, release: number): Multi {
  const keys = keysOf(plan), samples: Sample[] = [], zones: Zone[] = [], heard = takes.filter(t => peakOf(t.s) > 1e-4), out: Multi = { name, samples, zones }; if (!heard.length) return out;
  const vels = [...plan.vels].sort((a, b) => a - b), louds = heard.filter(t => t.vel === vels.at(-1)).map(t => loudest(t.s) - 20 * Math.log10(t.vel / 0.8)).sort((a, b) => a - b), mid = louds[louds.length >> 1] ?? LOUD, up = Math.pow(10, ((plan.kit ? HIT : LOUD) - mid) / 20);
  const round = !plan.kit && !plan.once && (plan.still !== undefined || heard.filter(t => holdsOn(t.s, plan.hold)).length > heard.length / 2); // all keys do the same, or some would stop sooner than their neighbours
  for (const t of heard) {
    const { sr } = t.s, i = keys.indexOf(t.key), v = vels.indexOf(t.vel), pk = peakOf(t.s), loop = round ? loopOf(t.s, plan.hold, plan.still) : undefined; let n = t.s.l.length; if (loop) n = loop.le + 32; else { const w = Math.round(sr * 0.02); while (n > w * 2 && rms(t.s, n - w, n) < pk * 0.0005) n -= w; }
    const same = !t.s.r || t.s.l.every((x, j) => Math.abs(x - t.s.r![j]!) < pk * 0.002), sides = same ? [t.s.l] : [t.s.l, t.s.r!], k = 0.97 / pk, half = plan.kit ? 0 : plan.step;
    sides.forEach((c, side) => {
      const x = c.slice(0, n); for (let j = 0; j < n; j++) x[j]! *= k; if (loop) { let xy = 0, xx = 1e-12, yy = 1e-12; for (let j = 1; j < 1500; j++) { const p = x[loop.le - j]!, q = x[loop.ls - j]!; xy += p * q; xx += p * p; yy += q * q; } smooth(x, loop.ls, loop.le, Math.round(sr * 0.2), xy / Math.sqrt(xx * yy)); } else { const f = Math.min(n, Math.round(sr * 0.03)); for (let j = 0; j < f; j++) x[n - 1 - j]! *= j / f; }
      zones.push({ kl: i === 0 && !plan.kit ? 0 : t.key - Math.floor((half - 1) / 2) * +!plan.kit, kh: i === keys.length - 1 && !plan.kit ? 127 : t.key + Math.floor(half / 2), vl: v === 0 ? 0 : Math.floor((vels[v - 1]! + vels[v]!) / 2 * 127) + 1, vh: v === vels.length - 1 ? 127 : Math.floor((vels[v]! + vels[v + 1]!) / 2 * 127), root: t.key, tune: 0, scale: 1, gain: up / k / t.vel, pan: same ? 0 : side ? 1 : -1, s: samples.length, ls: loop?.ls ?? 0, le: loop?.le ?? 0, loop: loop ? 1 : 0, a: 0, h: 0, d: 1, su: 1, r: plan.kit ? 20 : release / 0.6, cut: 20000, res: 0 }); samples.push({ sr, l: x });
    });
  }
  return out;
}
/** Left and right in turn, as the plugin gives them, cut into one sample. */
export const stereo = (raw: Float32Array, sr: number, from = 0, to = raw.length / 2): Sample => { const n = Math.max(0, to - from), l = new Float32Array(n), r = new Float32Array(n); for (let i = 0; i < n; i++) { l[i] = raw[(from + i) * 2]!; r[i] = raw[(from + i) * 2 + 1]!; } return { sr, l, r }; };
