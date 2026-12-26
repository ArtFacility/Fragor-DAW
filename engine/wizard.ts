// The melody and beat wizard: notes from a few sliders, by fixed rules. The same seed and settings always give the same notes.
// Every place in the pattern draws its chances once, from the seed and its position alone. So a slider that moves a little changes a few notes, and the tune stays the tune.
import type { Lane } from './figures.ts';
import { clamp } from './dsp.ts';
import type { Chord } from './hints.ts';
import type { Note } from './types.ts';

/** vibe: a place on the pad. For melodies the corners are Hook (0,0), Leaping (1,0), Flowing (0,1), Chords (1,1); for beats Four on the floor, Broken, Half time, Tribal. */
export interface Tune { seed: number; key: number; scale: number[]; len: number; notes: number; rhythm: number; range: number; vibe: [number, number]; bass?: boolean; chord?: (t: number) => Chord | null }
export interface Beat { seed: number; len: number; busy: number; off: number; fills: number; human: number; loose?: boolean; vibe: [number, number] }

const pc = (k: number) => ((Math.round(k) % 12) + 12) % 12;
/** 0..1, always the same for the same numbers. */
function draw(seed: number, a: number, b: number, c = 0): number { let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(a + 1, 0xc2b2ae35) ^ Math.imul(b + 7, 0x27d4eb2f) ^ Math.imul(c + 13, 0x165667b1); h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39); return ((h ^ (h >>> 15)) >>> 0) / 4294967296; }
/** How much each corner counts, adding up to 1. */
export const corners = ([x, y]: [number, number]): [number, number, number, number] => { const a = clamp(x, 0, 1), b = clamp(y, 0, 1); return [(1 - a) * (1 - b), a * (1 - b), (1 - a) * b, a * b]; };
const level = (t: number) => (t % 16 === 0 ? 0 : t % 8 === 0 ? 1 : t % 4 === 0 ? 2 : t % 2 === 0 ? 3 : 4), EVEN = [0, 0.1, 0.24, 0.48, 0.82];
const D = { rhythm: 1, source: 2, own: 3, pitch: 4, turn: 5, high: 6, limit: 7, snap: 8, loud: 9, hook: 10, chord: 11, fill: 12, time: 13 };

export function melody(o: Tune): Note[] {
  const { seed, len } = o, [hook, leap, flow, stack] = corners(o.vibe), n = o.scale.length, U = len >= 64 ? 16 : len >= 32 ? 8 : 4, units = Math.ceil(len / U), form = (u: number) => (u === units - 1 && units > 2 ? 3 : u % 4 === 1 ? 1 : u % 4 === 3 ? 1 : u % 4 === 2 ? 2 : 0), end = Math.max(0, (units - 1) * U + (U === 16 ? 8 : U === 8 ? 4 : 0)), last = end < len ? end : (units - 1) * U;
  const home = o.bass ? 40 : 67, tonic = home + (((o.key - home) % 12) + 18) % 12 - 6, midi = (d: number) => tonic + 12 * Math.floor(d / n) + o.scale[((d % n) + n) % n]!, tones = (t: number): number[] => { const c = o.chord?.(t); return c ? c.pcs.filter(p => o.scale.includes(pc(p - o.key))) : []; }, degPc = (d: number) => pc(midi(d));
  const near = (d: number, ok: (p: number) => boolean) => { for (let j = 0; j < 8; j++) { if (ok(degPc(d - j))) return d - j; if (ok(degPc(d + j))) return d + j; } return d; };
  // The line behind the flowing notes: one step up or down each beat, the same again where the motif returns.
  const B = Math.max(1, U / 4), walk: number[] = []; let at = Math.floor(draw(seed, D.pitch, 0) * 5) - 1, dir = draw(seed, D.pitch, 1) < 0.5 ? 1 : -1;
  for (let u = 0; u < units; u++) for (let b = 0; b < B; b++) { const i = u * B + b, f = form(u); if (u && b < B && (f === 0 || f === 2) && !(f === 2 && b === B - 1 && B > 1)) { walk.push(walk[b]!); at = walk[b]!; continue; } if (i) { if (draw(seed, D.turn, i) < 0.3) dir = -dir; if (at >= 5) dir = -1; if (at <= -3) dir = 1; at += dir; } walk.push(at); }
  const flowing = (t: number): number => { const b = Math.floor(t / 4), a = walk[b]!, z = walk[Math.min(walk.length - 1, b + 1)]!; if (t % 4 === 0) return a; const up = draw(seed, D.turn, 900 + t % U, form(Math.floor(t / U)) === 3 ? 1 : 0) < 0.5 ? 1 : -1, half = Math.abs(a + up - z) <= 2 ? a + up : a - up; return t % 4 === 2 ? half : t % 4 === 1 ? a - (half - a) : half + Math.sign(z - half || 1); };
  const LATCH = n >= 7 ? [0, 0, 2, 4, 1, 2, 4, 5] : [0, 0, 2, 1, 3, 2, 1, 3], hooked = (i: number) => LATCH[Math.floor(draw(seed, D.hook, i >> 1) * LATCH.length)]! + (i & 1 ? 1 - Math.round(draw(seed, D.hook, i, 1)) : 0);
  const leaping = (t: number, u: number, i: number) => { const hi = ((t >> 2) + (t >> 1) + t) & 1, d = draw(seed, D.high, i, form(u) === 3 ? 1 : 0); return hi ? 4 + Math.floor(d * 5) : -3 - Math.floor(d * 4); };
  const starts: { t: number; d: number; from: number }[] = [], reach = 1.6 + clamp(o.range, 0, 1) * (o.bass ? 4.5 : 6), many = 0.03 + 0.97 * Math.pow(clamp(o.notes, 0, 1), 0.7);
  for (let t = 0; t < len && t <= last; t++) {
    const u = Math.floor(t / U), i = t % U, f = form(u), mine = draw(seed, D.own, u, i), L = level(t), motif = f === 0 || f === 2 || hook * 1.02 > mine || (f === 1 && mine < 0.5), w = motif ? 0 : 1 + u, r = clamp(o.rhythm, 0, 1) * 0.85;
    // The last part keeps a returning motif from gaining or losing a note in every bar at the same moment.
    const need = (EVEN[L]! + draw(seed, D.rhythm, w, i) * 0.12) * (1 - r) + (0.05 * L + draw(seed, D.rhythm, w, i + 40) * 0.8) * r + stack * 0.3 * (L / 4) + draw(seed, D.own, u, i + 60) * 0.18 * (1 - hook); if (t && t !== last && need > many) continue;
    // Which corner this note listens to: the more a corner counts, the more notes go its way. Spread evenly over the pattern, so that no small move takes many at once.
    const s = (draw(seed, D.source, 0) + t * 0.6180339887) % 1, from = s < hook ? 0 : s < hook + leap ? 1 : s < hook + leap + flow ? 2 : 3, chord = tones(t); let d = from === 0 ? hooked(i) : from === 1 ? leaping(t, u, i) : flowing(t);
    const lim = Math.floor(reach + (draw(seed, D.limit, w, i) + draw(seed, D.limit, u, i + 60) * (1 - hook)) / (2 - hook) - 0.5), mid = 1; while (d > mid + lim) d -= Math.max(1, d - mid - lim > n ? n : 2 * (d - mid - lim)); while (d < mid - lim) d += Math.max(1, mid - lim - d > n ? n : 2 * (mid - lim - d)); d = clamp(d, mid - lim, mid + lim);
    if (chord.length && from) { if (o.bass && L < 2) d = near(d, p => p === (o.chord!(t)!.root)); else if (from === 1 || from === 3 || L < 2 || (L === 2 && draw(seed, D.snap, w, i) < 0.35)) d = near(d, p => chord.includes(p)); }
    if (t === last) { const rest = chord.length ? (chord.includes(o.chord!(t)!.root) ? o.chord!(t)!.root : chord[0]!) : pc(o.key); d = near(clamp(d, -2, 4), p => p === rest); }
    starts.push({ t, d, from });
  }
  const out: Note[] = [];
  starts.forEach(({ t, d, from }, j) => {
    const gap = (starts[j + 1]?.t ?? len) - t, L = level(t), long = t === last ? gap : from === 2 ? Math.min(gap, 8) : from === 3 ? gap : from === 1 ? Math.min(gap, 2) * 0.8 : Math.min(gap, 3) * 0.9, v = +clamp(0.62 + (4 - L) * 0.06 + (draw(seed, D.loud, t) - 0.5) * 0.16, 0.2, 1).toFixed(2), k = clamp(midi(d), 12, 115); out.push({ t, d: +Math.max(0.25, Math.min(long, len - t)).toFixed(2), k, v });
    if (from !== 3) return; const set = tones(t), ok = set.length ? set : [0, 2, 4].map(x => degPc(d - 4 + x)); let left = o.bass ? 1 : [0.4 + stack, stack * 1.2, stack * 0.35].filter((p, x) => draw(seed, D.chord, t, x) < p).length; for (let x = d - 1; x > d - 12 && left; x--) if (ok.includes(degPc(x)) && k - midi(x) > 2 && (!o.bass || degPc(x) === pc(k) || pc(k - midi(x)) === 7)) { out.push({ t, d: out.at(-1)!.d, k: clamp(midi(x), 12, 115), v: +(v * 0.9).toFixed(2) }); left--; }
  });
  return out;
}

// ---- Beats ----
export const LANES: Lane[] = ['kick', 'snare', 'hat', 'open', 'tom'];
/** How much a hit belongs on each sixteenth of a bar, 0 to 9, for the four corners. */
const FEEL: Record<Lane, [string, string, string, string]> = {
  kick: ['9010910290109103', '9013020190620130', '9001010203010020', '9003002091030020'],
  snare: ['0010900100109012', '0100900201013902', '0001000090000102', '0002001003000200'],
  hat: ['5181528151815281', '8272837282728373', '9040703090407040', '4020403040204030'],
  open: ['0080008000800080', '0000003000500006', '0000000400000005', '0000002000000030'],
  tom: ['0000000100000102', '0000001000100200', '0000000000010203', '7036207370363075'],
};
/** A beat, line by line. A line that is left out of the result by the caller doesn't change the others. */
export function beatOf(o: Beat): Record<Lane, Note[]> {
  const w = corners(o.vibe), out = { kick: [], snare: [], hat: [], open: [], tom: [] } as Record<Lane, Note[]>, bars = Math.ceil(o.len / 16);
  LANES.forEach((lane, l) => {
    const feel = FEEL[lane];
    for (let t = 0; t < o.len; t++) {
      const i = t % 16, bar = Math.floor(t / 16), odd = bar % 4 === 1 || bar % 4 === 3 ? 1 : 0, L = level(t); let s = 0; for (let c = 0; c < 4; c++) s += w[c]! * +feel[c]![i]! / 9;
      const own = draw(o.seed, 100 + l, i, odd), sure = s > 0.75 ? 1 : 0, need = 0.74 - clamp(o.busy, 0, 1) * 0.62, push = (L > 2 ? 1 : L === 2 ? -0.35 : -0.15) * (clamp(o.off, 0, 1) - 0.3) * 0.45 * (1 - sure * 0.7) * (s > 0.02 || lane !== 'tom' ? 1 : 0); let give = s + (s > 0.02 ? (own - 0.5) * 0.3 : (own - 1) * 0.25) + push;
      if (lane === 'open' && w[0] < 0.5) give -= 0.08; let v = 0.5 + 0.35 * Math.min(1, s) + (L < 3 ? 0.08 : 0);
      if (o.fills > 0 && (bar === bars - 1 || bar % 4 === 3) && i >= 8) { const f = draw(o.seed, D.fill, i, bar * 8 + l), late = (i - 8) / 8; if ((lane === 'snare' || lane === 'tom') && f < clamp(o.fills, 0, 1) * (0.25 + 0.75 * late)) { give = 2; v = 0.5 + 0.4 * late; } }
      if (give < need) continue;
      const h = clamp(o.human, 0, 1), soft = (draw(o.seed, D.loud, t, l) - 0.5) * 0.45 * h - (L > 2 ? 0.1 * h : 0), late = o.loose ? (draw(o.seed, D.time, t, l) - 0.35) * 0.3 * h : 0; out[lane].push({ t: +clamp(t + late, 0, o.len - 0.25).toFixed(3), d: 1, k: 60, v: +clamp(v + soft, 0.12, 1).toFixed(2) });
    }
  });
  const shut = new Set(out.open.map(n => Math.round(n.t))); out.hat = out.hat.filter(n => !shut.has(Math.round(n.t))); return out; // one pair of hats can't be open and closed at once
}
