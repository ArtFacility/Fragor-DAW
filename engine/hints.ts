// What might come next. Everything here follows from the key, what sounds at that moment, the shape of the line so far and its rhythm: the same song always gives the same answer.
import { Rng, clamp } from './dsp.ts';
import type { Note } from './types.ts';

export type Role = 'melody' | 'bass' | 'chords';
/** A note of another channel, or of a pattern shown as a ghost. who: how to name it to the user. */
export interface Other extends Note { who: string }
export interface Ctx { key: number; scale: number[]; keyName: string; role: Role; notes: Note[]; others: Other[]; len: number }
export interface Hint { t: number; d: number; k: number; s: number; why: string }
export interface Chord { root: number; kind: string; name: string; pcs: number[] }

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], pc = (k: number) => ((Math.round(k) % 12) + 12) % 12, SHAPES: [string, number[]][] = [['', [0, 4, 7]], ['m', [0, 3, 7]], ['7', [0, 4, 7, 10]], ['m7', [0, 3, 7, 10]], ['maj7', [0, 4, 7, 11]], ['dim', [0, 3, 6]], ['aug', [0, 4, 8]], ['sus4', [0, 5, 7]], ['sus2', [0, 2, 7]], ['5', [0, 7]]];
export const inScale = (c: Pick<Ctx, 'key' | 'scale'>, k: number) => c.scale.includes(pc(k - c.key));
const named = (root: number, kind: string): Chord => ({ root: pc(root), kind, name: NAMES[pc(root)]! + kind, pcs: SHAPES.find(s => s[0] === kind)![1].map(i => pc(root + i)) });
/** The three-note chord the scale builds on one of its notes. */
export function triad(c: Pick<Ctx, 'key' | 'scale'>, root: number): Chord { const has = (i: number) => inScale(c, root + i), at = c.scale.length === 7 ? c.scale.indexOf(pc(root - c.key)) : -1; if (at >= 0) { const up = (n: number) => (c.scale[(at + n) % 7]! - c.scale[at]! + 12) % 12, own = SHAPES.find(s => s[1].length === 3 && s[1][1] === up(2) && s[1][2] === up(4)); if (own) return named(root, own[0]); } const kind = has(7) ? (has(4) && !has(3) ? '' : has(3) ? 'm' : has(4) ? '' : has(5) ? 'sus4' : '5') : has(6) && has(3) ? 'dim' : '5'; return named(root, kind); }
/** The chord that these notes make, the lowest being its likely root. */
export function nameChord(ks: { k: number; w?: number }[], c?: Pick<Ctx, 'key' | 'scale'>): Chord | null {
  if (!ks.length) return null; const w = new Map<number, number>(); let low = ks[0]!.k, all = 0; for (const n of ks) { const x = n.w ?? 1; w.set(pc(n.k), (w.get(pc(n.k)) ?? 0) + x); all += x; low = Math.min(low, n.k); } if (w.size === 1) return c ? triad(c, low) : null;
  let best: Chord | null = null, top = -1e9; for (let root = 0; root < 12; root++) for (const [kind, iv] of SHAPES) { let s = 0; for (const i of iv) s += w.has(pc(root + i)) ? w.get(pc(root + i))! / all : -0.34; for (const [p, x] of w) if (!iv.some(i => pc(root + i) === p)) s -= x / all; if (pc(low) === root) s += 0.3; if (c && !iv.every(i => inScale(c, root + i))) s -= 0.12; s -= iv.length * 0.01; if (kind === '5' || kind.startsWith('sus')) s -= 0.08; if (s > top) { top = s; best = named(root, kind); } } return top > 0.1 ? best : null;
}
/** The chord the other channels make around a moment. */
export function chordAt(c: Ctx, t: number): Chord | null {
  const at = (a: number, b: number) => c.others.filter(n => n.t < b && n.t + n.d > a).map(n => ({ k: n.k, w: Math.min(b, n.t + n.d) - Math.max(a, n.t) })); let l = at(t, t + 0.5); if (new Set(l.map(n => pc(n.k))).size < 3) { const h = Math.floor(t / 8) * 8; const wide = at(h, h + 8); if (wide.length) l = wide; } return nameChord(l, c);
}
const around = (c: Ctx, t: number, d: number) => c.others.filter(n => n.t < t + Math.min(d, 2) - 0.01 && n.t + n.d > t + 0.01), interval = (a: number, b: number) => { const i = Math.abs(a - b) % 12; return Math.min(i, 12 - i); };
/** How well a note would sit at a moment, 0..1, with the main reason in plain words. prev: the notes of the line before it. */
export function fit(c: Ctx, t: number, d: number, k: number, prev = c.notes.filter(n => n.t + 0.01 < t).sort((a, b) => a.t - b.t), chord = chordAt(c, t)): { s: number; why: string } {
  let s = 0.42, good = '', bad = '', most = 0, worst = 0; const add = (v: number, why = '') => { s += v; if (v > most && why) { most = v; good = why; } if (v < worst && why) { worst = v; bad = why; } }, strong = t % 4 < 0.01, inside = inScale(c, k);
  add(inside ? 0.1 : -0.34, inside ? 'in the key' : `outside ${c.keyName}`); if (pc(k - c.key) === 0) add(0.03, 'the home note');
  if (chord) { const i = chord.pcs.indexOf(pc(k)); if (i === 0) add(c.role === 'bass' ? 0.34 : 0.17, `the root of ${chord.name}`); else if (i > 0) add(c.role === 'bass' ? (pc(k - chord.root) === 7 ? 0.2 : 0.06) : 0.19, `part of ${chord.name}`); else add(strong || d > 2.5 ? -0.1 : 0, `not in ${chord.name}`); }
  for (const o of around(c, t, d)) if (interval(o.k, k) === 1) { const near = Math.abs(o.k - k) < 14; add(near ? -0.3 : -0.16, `a half-step from ${o.who}`); if (near) break; } else if (interval(o.k, k) === 6 && !(chord?.pcs.includes(pc(k)))) add(-0.07, `an uneasy distance from ${o.who}`);
  const beside = c.notes.filter(n => Math.abs(n.t - t) < 0.01 && n.k !== k); for (const b of beside) { const i = interval(b.k, k); add(i === 0 ? 0.02 : i === 1 ? -0.3 : i === 2 ? -0.08 : i === 6 ? -0.1 : 0.12, i === 1 ? 'a half-step from its neighbour' : i > 2 && i < 6 ? 'fills out the chord' : ''); }
  const a = prev.at(-1), b = prev.at(-2); if (a && !beside.length) {
    const j = k - a.k, by = Math.abs(j); if (c.role === 'bass') add(by === 0 ? 0.05 : by <= 7 || by === 12 ? 0.05 : -0.1, by > 12 ? 'a big jump' : ''); else add(by === 0 ? 0.03 : by <= 2 ? 0.2 : by <= 4 ? 0.12 : by === 5 || by === 7 ? 0.05 : by <= 7 ? -0.03 : by === 12 ? 0 : by < 12 ? -0.12 : -0.3, by > 7 ? 'a big jump' : by && by <= 2 ? (j > 0 ? 'one step up' : 'one step down') : '');
    if (b) { const was = a.k - b.k; if (Math.abs(was) >= 5 && j && Math.sign(j) !== Math.sign(was) && by <= 4) add(0.09, 'turns back after the jump'); if (Math.abs(was) >= 5 && Math.sign(j) === Math.sign(was) && by >= 5) add(-0.12, 'two jumps the same way'); if (Math.abs(was) <= 2 && was && Math.sign(j) === Math.sign(was) && by <= 2 && by) add(0.04, 'goes on the same way'); if (!was && !j && prev.at(-3)?.k === k) add(-0.12, 'the same note again'); }
    if (pc(a.k - c.key) === 11 && c.scale.includes(11) && j === 1) add(0.12, 'the note before leads here');
  }
  if (prev.length > 2) { const r = prev.slice(-12), mid = r.reduce((x, n) => x + n.k, 0) / r.length; add(-Math.min(0.2, Math.max(0, Math.abs(k - mid) - 7) * 0.03), k > mid ? 'far above the rest' : 'far below the rest'); } else if (!prev.length && !beside.length) { const home = c.role === 'bass' ? 40 : c.role === 'chords' ? 60 : 69; add(-Math.min(0.25, Math.max(0, Math.abs(k - home) - 9) * 0.03), k > home ? 'very high for this' : 'very low for this'); }
  s = clamp(s, 0, 1); return { s, why: s < 0.42 ? bad || good : good || bad };
}
/** The usual length of the line's notes, and where the next one would start, after the rhythm of the bar before. */
export function nextSlot(c: Ctx, after: Note): { t: number; d: number } {
  const end = +(after.t + after.d).toFixed(3), back = c.notes.filter(n => n.t >= after.t - 16.01 && n.t < after.t), like = c.notes.find(n => Math.abs(n.t - (after.t - 16)) < 0.01); if (like) { const n = [...c.notes].filter(n => n.t > after.t - 16 + 0.01).sort((a, b) => a.t - b.t)[0]; if (n && n.t + 16 >= end - 0.01 && n.t < after.t) return { t: n.t + 16, d: n.d }; }
  const l = new Map<number, number>(); for (const n of [...back, after]) l.set(n.d, (l.get(n.d) ?? 0) + 1); return { t: end, d: [...l].sort((a, b) => b[1] - a[1] || (b[0] === after.d ? 1 : -1))[0]![0] };
}
/** The best notes to follow (or, for chords, to join) one that was just written. */
export function suggest(c: Ctx, after: Note, count = 5): Hint[] {
  const here = c.notes.filter(n => Math.abs(n.t - after.t) < 0.01); if (c.role === 'chords' && here.length < 3) return rank(c, after.t, after.d, here.map(n => n.k), count, c.notes.filter(n => n.t < after.t - 0.01));
  const { t, d } = nextSlot(c, after); if (t >= c.len - 0.01 || c.notes.some(n => n.t > after.t + 0.01 && n.t < t + d - 0.01 && n.t + n.d > t + 0.01)) return []; return rank(c, t, Math.min(d, c.len - t), [], count, c.notes.filter(n => n.t < t - 0.01));
}
function rank(c: Ctx, t: number, d: number, skip: number[], count: number, before: Note[]): Hint[] {
  const prev = [...before].sort((a, b) => a.t - b.t || a.k - b.k), mid = skip.length ? skip.reduce((a, k) => a + k, 0) / skip.length : prev.at(-1)?.k ?? (c.role === 'bass' ? 40 : 67), chord = chordAt(c, t), o: Hint[] = [];
  for (let k = Math.max(12, Math.round(mid) - 12); k <= Math.min(120, mid + 12); k++) { if (skip.includes(k) || !inScale(c, k)) continue; o.push({ t, d, k, ...fit(c, t, d, k, prev, chord) }); } return o.sort((a, b) => b.s - a.s || Math.abs(a.k - mid) - Math.abs(b.k - mid) || a.k - b.k).slice(0, count);
}
/** What sort of line a channel holds, from its notes, or from its name while it is empty. */
export function roleOf(notes: Note[], name: string): Role { if (notes.length > 2) { const mean = notes.reduce((a, n) => a + n.k, 0) / notes.length, at = new Set(notes.map(n => Math.round(n.t * 4))).size; if (notes.length / at >= 1.8) return 'chords'; if (mean < 50) return 'bass'; return /bass|sub\b/i.test(name) && mean < 56 ? 'bass' : 'melody'; } return /bass|sub\b/i.test(name) ? 'bass' : /pad|chord|string|organ|choir|piano|comp/i.test(name) ? 'chords' : 'melody'; }

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]; // how much each note belongs to a key, as listeners rated it (Krumhansl)
/** The keys that the notes suggest, best first. sure: 0..1, how far ahead of the next it is. */
export function findKey(notes: Note[]): { key: number; scale: 'major' | 'minor'; sure: number }[] {
  const w = Array<number>(12).fill(0); for (const n of notes) w[pc(n.k)]! += Math.min(n.d, 8) * (n.v ?? 0.8); if (w.filter(x => x).length < 3) return []; const total = w.reduce((a, v) => a + v); const cor = (p: number[], r: number) => { const a = w.map((_, i) => w[(i + r) % 12]!), ma = a.reduce((x, y) => x + y) / 12, mp = p.reduce((x, y) => x + y) / 12; let n = 0, da = 0, dp = 0; a.forEach((x, i) => { n += (x - ma) * (p[i]! - mp); da += (x - ma) ** 2; dp += (p[i]! - mp) ** 2; }); return n / Math.sqrt(da * dp || 1); };
  const first = [...notes].sort((a, b) => a.t - b.t || a.k - b.k)[0]!, end = notes.reduce((a, n) => (n.t + n.d > a.t + a.d ? n : a)); const l = Array.from({ length: 12 }, (_, r) => [{ key: r, scale: 'major' as const, s: cor(MAJOR, r) }, { key: r, scale: 'minor' as const, s: cor(MINOR, r) }]).flat().map(x => ({ ...x, s: x.s - 0.5 * w.reduce((a, v, i) => a + ((x.scale === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10, 11]).includes(pc(i - x.key)) ? 0 : v), 0) / total + (pc(first.k) === x.key ? 0.06 : 0) + (pc(end.k) === x.key ? 0.08 : 0) })).sort((a, b) => b.s - a.s); return l.slice(0, 3).map((x, i) => ({ key: x.key, scale: x.scale, sure: clamp((x.s - (l[i + 1]?.s ?? 0)) * 6, 0, 1) }));
}

const GOES: Record<number, [number, string][]> = { 0: [[3, 'opens up'], [4, 'builds tension'], [5, 'turns wistful'], [1, 'moves on gently']], 1: [[4, 'the classic way on'], [3, 'stays soft'], [6, 'darker']], 2: [[5, 'falls naturally'], [3, 'warm'], [0, 'home']], 3: [[4, 'towards the peak'], [0, 'gently home'], [1, 'a detour'], [5, 'a shade darker']], 4: [[0, 'home'], [5, 'a surprise instead of home'], [3, 'steps back']], 5: [[3, 'a favourite'], [1, 'keeps moving'], [4, 'lifts'], [2, 'floats']], 6: [[0, 'home'], [2, 'bright turn'], [5, 'falls back']] };
/** Chords that like to follow the last one, voiced close to it. */
export function nextChords(c: Ctx, from: Note[]): { chord: Chord; keys: number[]; why: string }[] {
  if (c.scale.length < 7) return [0, 1, 2, 3, 4].flatMap(i => (c.scale[i] === undefined ? [] : [{ chord: triad(c, c.key + c.scale[i]!), keys: voice(triad(c, c.key + c.scale[i]!), from.map(n => n.k)), why: i ? '' : 'home' }])); const now = nameChord(from.map(n => ({ k: n.k })), c), deg = now ? c.scale.indexOf(pc(now.root - c.key)) : -1, minor = c.scale.includes(3) && !c.scale.includes(4);
  const l = deg < 0 ? [[0, 'home'], [5, 'wistful'], [3, 'open'], [4, 'tense']] as [number, string][] : minor && deg === 0 ? [[5, 'wide and heroic'], [6, 'marching'], [3, 'darker'], [4, 'pulls back home'], [2, 'brighter']] as [number, string][] : minor && deg === 5 ? [[6, 'climbs'], [2, 'brighter'], [3, 'darker'], [0, 'home']] as [number, string][] : GOES[deg % 7]!;
  const o = l.map(([d, why]) => { const chord = triad(c, c.key + c.scale[d % c.scale.length]!); return { chord, keys: voice(chord, from.map(n => n.k)), why }; }); if (minor && deg !== 4 && !o.some(x => x.chord.name === NAMES[pc(c.key + 7)])) { const v = named(c.key + 7, ''); o.push({ chord: v, keys: voice(v, from.map(n => n.k)), why: 'strong pull home, borrowed note' }); } return o;
}
/** The chord's notes as close as possible to the last chord's. */
export function voice(ch: Chord, near: number[]): number[] { const n = near.length > 2 ? near.length : 3, mid = near.length ? near.reduce((a, k) => a + k, 0) / near.length : 62; let best: number[] = [], top = 1e9; for (let inv = 0; inv < ch.pcs.length; inv++) for (let o = 1; o < 9; o++) { const ks: number[] = []; let k = o * 12 + ch.pcs[inv]!; for (let i = 0; i < Math.min(n, ch.pcs.length + 1); i++) { const p = ch.pcs[(inv + i) % ch.pcs.length]!; while (pc(k) !== p) k++; ks.push(k); k++; } const m = Math.abs(ks.reduce((a, x) => a + x, 0) / ks.length - mid) + (near.length ? ks.reduce((a, x) => a + Math.min(...near.map(y => Math.abs(y - x))), 0) * 0.5 : inv * 2); if (m < top) { top = m; best = ks; } } return best; }

/** The next bar, in the manner of the ones before: their rhythm, with notes that fit. Another seed gives another. */
export function goOn(c: Ctx, start: number, seed: number): Note[] {
  const r = new Rng(seed * 6011 + 7), bars = [...new Set(c.notes.map(n => Math.floor(n.t / 16)))].filter(b => b * 16 < start).sort((a, b) => a - b); if (!bars.length) return []; const src = bars[r.next() < 0.7 ? bars.length - 1 : Math.floor(r.next() * bars.length)]!, model = c.notes.filter(n => Math.floor(n.t / 16) === src).sort((a, b) => a.t - b.t || a.k - b.k), done: Note[] = c.notes.filter(n => n.t < start).sort((a, b) => a.t - b.t), out: Note[] = [], end = ((start / 16) | 0) % 4 === 3;
  const groups: Note[][] = []; for (const n of model) { const g = groups.at(-1); if (g && Math.abs(g[0]!.t - n.t) < 0.05) g.push(n); else groups.push([n]); }
  groups.forEach((g, i) => {
    const t = start + g[0]!.t - src * 16, last = i === groups.length - 1; if (c.role === 'chords' && g.length > 1) { const opts = nextChords(c, (out.length ? out : done).filter((n, _, l) => Math.abs(n.t - l.at(-1)!.t) < 0.05)), ch = chordAt(c, t), p = ch ? { keys: voice(ch, g.map(n => n.k)) } : opts[Math.floor(r.next() * Math.min(3, opts.length))]; if (p) for (const k of p.keys) out.push({ t, d: g[0]!.d, k, v: g[0]!.v }); return; }
    const m = g[0]!; if (!last && i && r.next() < 0.1) { const p = out.at(-1); if (p && p.t + p.d >= t - 0.01) { p.d += m.d; return; } } const prev = [...done, ...out], ref = (prev.at(-1)?.k ?? m.k), was = i ? m.k - groups[i - 1]![0]!.k : 0, chord = chordAt(c, t); let sum = 0; const cs: [number, number][] = [];
    for (let k = ref - 12; k <= ref + 12; k++) { if (!inScale(c, k)) continue; let s = fit(c, t, m.d, k, prev, chord).s; if (was && Math.sign(k - ref) === Math.sign(was)) s += 0.12; if (was && k - ref === was) s += 0.08; if (Math.abs(k - m.k) > 9) s -= 0.15; if (last && end && pc(k - c.key) === 0) s += 0.3; const w = Math.exp((s - 0.6) * 13); sum += w; cs.push([k, w]); }
    let x = r.next() * sum, k = ref; for (const [q, w] of cs) { x -= w; if (x <= 0) { k = q; break; } } out.push({ t, d: m.d, k, v: m.v, ...(m.s ? { s: true } : {}) });
  }); return out.filter(n => n.t < start + 16);
}

export type Drum = 'kick' | 'snare' | 'hat' | 'clap' | 'tom';
export const drumOf = (name: string, kind?: number): Drum => (/kick|bd|boom/i.test(name) ? 'kick' : /snare|rim|sd/i.test(name) ? 'snare' : /hat|shaker|ride|cymbal|noise|tick/i.test(name) ? 'hat' : /clap|snap/i.test(name) ? 'clap' : /tom|timpani|conga|bongo/i.test(name) ? 'tom' : (['kick', 'snare', 'hat', 'clap', 'tom'] as const)[kind ?? 4] ?? 'tom');
const USUAL: Record<Drum, number[]> = { kick: [1, 0, 0.15, 0.2, 0.3, 0, 0.42, 0.25, 0.8, 0, 0.55, 0.2, 0.3, 0, 0.4, 0.15], snare: [0, 0, 0, 0.05, 1, 0, 0.1, 0.3, 0, 0.25, 0.1, 0, 1, 0, 0.2, 0.35], clap: [0, 0, 0, 0, 1, 0, 0, 0.1, 0, 0, 0.1, 0, 1, 0, 0, 0.2], hat: [0.75, 0.3, 0.85, 0.3, 0.7, 0.3, 0.85, 0.3, 0.75, 0.3, 0.85, 0.3, 0.7, 0.3, 0.85, 0.4], tom: [0.1, 0, 0, 0.2, 0, 0, 0.3, 0, 0, 0, 0.3, 0.2, 0.3, 0.5, 0.6, 0.6] };
/** Steps where another hit would sit well, best first. others: the hits of the other drums. */
export function drumHints(drum: Drum, hits: number[], others: { t: number; drum: Drum }[], len: number, count = 4): Hint[] {
  const has = new Set(hits.map(t => Math.round(t))), o: Hint[] = [], bars = Math.max(1, len / 16); for (let t = 0; t < len; t++) {
    if (has.has(t)) continue; let s = USUAL[drum][t % 16]!, why = drum === 'snare' || drum === 'clap' ? (t % 8 === 4 ? 'the backbeat' : 'a ghost hit') : t % 16 === 0 ? 'the first beat' : t % 4 === 0 ? 'on the beat' : t % 2 === 0 ? 'between the beats' : 'a push into the next beat';
    for (const by of [16, 8, 4, 2]) { const seen = hits.filter(h => h !== t && Math.abs(h - t) % by < 0.01 && Math.abs(h - t) <= 16 * bars).length, could = Math.floor(len / by) - 1; if (seen > 1 && seen / could > 0.4) { s += 0.5 * seen / could; if (seen / could > 0.6) why = 'goes on with the pattern'; } } if (has.has(t - 16) || has.has(t + 16)) { s += 0.3; why = 'as in the other bar'; }
    if (has.size && (has.has(t - 1) || has.has(t + 1)) && drum !== 'hat') s -= 0.3; const at = others.filter(x => Math.abs(x.t - t) < 0.5).map(x => x.drum); if ((drum === 'kick' && (at.includes('snare') || at.includes('clap'))) || ((drum === 'snare' || drum === 'clap') && at.includes('kick') && t % 8 !== 4)) s -= 0.35; if (s > 0.35) o.push({ t, d: 1, k: 60, s: clamp(s, 0, 1), why }); }
  return o.sort((a, b) => b.s - a.s || a.t - b.t).slice(0, count);
}
/** The next bar for a drum: the one before, with a small change, or a fill at the end of four. */
export function drumsOn(hits: Note[], start: number, seed: number): Note[] { const r = new Rng(seed * 5003 + 1), src = Math.floor((start - 1) / 16) * 16, b = hits.filter(n => n.t >= src && n.t < start).map(n => ({ ...n, t: n.t - src + start })); if (!b.length) return []; const out = b.filter((n, i) => i === 0 || r.next() > 0.08), at = start + 8 + Math.floor(r.next() * 8); if (r.next() < 0.6 && !out.some(n => Math.abs(n.t - at) < 0.5)) out.push({ ...b[0]!, t: at, v: 0.55 }); return out.sort((x, y) => x.t - y.t); }
