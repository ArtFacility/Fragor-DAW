// Random but sensible edits, as the app makes them, for the tests of shared editing.
import { produce } from 'immer';
import { FX, fromUnit, INST, type Def } from '../defs.ts';
import { withIds } from '../ops.ts';
import { channel, fx, inst, newSong, pattern, track, uid } from '../song.ts';
import type { FxType, Song } from '../types.ts';

export type Rand = () => number;
export const random = (seed: number): Rand => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const of = <T>(r: Rand, l: readonly T[]): T => l[Math.floor(r() * l.length)]!, num = (r: Rand, n: number) => Math.floor(r() * n), two = (x: number) => Math.round(x * 100) / 100;
const turn = (d: Def, r: Rand) => Math.min(d.max, Math.max(d.min, +fromUnit(d, r()).toFixed(4)));
const move = <T>(r: Rand, l: T[]) => { if (l.length > 1) l.splice(num(r, l.length), 0, ...l.splice(num(r, l.length), 1)); };
const FXS: FxType[] = ['eq', 'filter', 'dist', 'delay', 'reverb', 'duck'];

const EDITS: ((s: Song, r: Rand) => void)[] = [
  (s, r) => { for (let i = 0; i < 4; i++) { const p = of(r, s.patterns), c = of(r, s.channels); (p.notes[c.id] ??= []).push({ t: num(r, p.len), d: 1 + num(r, 4), k: 40 + num(r, 40), v: two(0.2 + r() * 0.8) }); } },
  (s, r) => { const l = Object.values(of(r, s.patterns).notes).flat(); for (const n of l.slice(0, 3)) { n.t = num(r, 16); if (r() < 0.5) n.k = 40 + num(r, 40); if (r() < 0.2) n.s = !n.s; if (r() < 0.2) delete n.s; } },
  (s, r) => { const p = of(r, s.patterns), k = of(r, [...Object.keys(p.notes), '']); if (p.notes[k]) { p.notes[k] = p.notes[k]!.filter(() => r() < 0.4); if (!p.notes[k]!.length) delete p.notes[k]; } },
  (s, r) => { const p = of(r, s.patterns); p.notes[of(r, s.channels).id] ??= []; },
  (s, r) => { const p = of(r, s.patterns), a = of(r, s.channels).id, b = of(r, s.channels).id, n = p.notes[a]?.pop(); if (n) (p.notes[b] ??= []).push(n); },
  (s, r) => { const p = of(r, s.patterns); s.patterns.splice(num(r, s.patterns.length + 1), 0, r() < 0.5 ? pattern('New', '#D4A052') : { ...structuredClone(JSON.parse(JSON.stringify(p))), id: uid(), name: 'Copy' }); },
  (s, r) => { if (s.patterns.length < 2) return; const id = of(r, s.patterns).id; s.patterns = s.patterns.filter(p => p.id !== id); for (const t of s.tracks) t.clips = t.clips.filter(c => c.p !== id); },
  (s, r) => { const p = of(r, s.patterns); p.len = of(r, [8, 16, 32]); p.name = 'P' + num(r, 99); move(r, s.patterns); },
  (s, r) => { for (let i = 0; i < 3; i++) of(r, s.tracks).clips.push({ id: uid(), p: of(r, s.patterns).id, t: num(r, 20) * 16, l: 16, o: 0 }); },
  (s, r) => { const a = of(r, s.tracks), c = a.clips.shift(); if (c) of(r, s.tracks).clips.push({ ...c, t: num(r, 20) * 16 }); },
  (s, r) => { const c = of(r, s.tracks).clips[0]; if (c) { if (r() < 0.5) c.mute = true; else delete c.mute; c.l = 4 + num(r, 20); c.k = num(r, 12); } },
  (s, r) => { const t = of(r, s.tracks); t.clips = t.clips.filter(() => r() < 0.6); },
  (s, r) => { s.tracks.splice(num(r, s.tracks.length + 1), 0, track('T', '#6F9BD6')); move(r, s.tracks); },
  (s, r) => { if (s.tracks.length < 2) return; const id = of(r, s.tracks).id; s.tracks = s.tracks.filter(t => t.id !== id); s.autos = s.autos.filter(a => !a.target.startsWith(`tr/${id}/`)); },
  (s, r) => { const t = of(r, s.tracks); t.vol = two(r()); t.sends[num(r, 2)] = two(r()); t.solo = !t.solo; s.master.vol = two(r()); s.sends[num(r, 2)]!.vol = two(r()); },
  (s, r) => { const c = channel('C', inst(of(r, ['chip', 'sub', 'fm', 'drum'])), '#C77FA8'); s.channels.splice(num(r, s.channels.length + 1), 0, c); of(r, s.patterns).notes[c.id] = [{ t: 0, d: 1, k: 60, v: 0.8 }]; },
  (s, r) => { if (s.channels.length < 2) return; const id = of(r, s.channels).id; s.channels = s.channels.filter(c => c.id !== id); for (const p of s.patterns) delete p.notes[id]; s.autos = s.autos.filter(a => !a.target.startsWith(`ch/${id}/`)); },
  (s, r) => { const c = of(r, s.channels); c.inst = inst(of(r, ['chip', 'sub', 'fm', 'drum'])); c.vol = two(r()); },
  (s, r) => { const c = of(r, s.channels), k = of(r, INST[c.inst.type].defs); c.inst.p[k.k] = turn(k, r); if (r() < 0.3) c.inst.cuts = Array.from({ length: 1 + num(r, 4) }, (_, i) => i / 8); else if (r() < 0.3) delete c.inst.cuts; },
  (s, r) => { const l = of(r, [of(r, s.channels), of(r, s.tracks), of(r, s.sends), s.master]).fx; l.splice(num(r, l.length + 1), 0, fx(of(r, FXS))); move(r, l); },
  (s, r) => { const [at, h] = of(r, [...s.channels.map(c => [`ch/${c.id}`, c] as const), ...s.tracks.map(t => [`tr/${t.id}`, t] as const), ['send/0', s.sends[0]!] as const, ['master', s.master] as const].filter(x => x[1].fx.length)) ?? []; if (!h) return; const f = of(r, h.fx); if (r() < 0.5) { f.on = !f.on; const k = of(r, FX[f.type].defs); f.p[k.k] = turn(k, r); } else { h.fx = h.fx.filter(x => x !== f); s.autos = s.autos.filter(a => !a.target.startsWith(`${at}/fx/${f.id}/`)); } },
  (s, r) => { const t = of(r, s.tracks), l = t.fx[0]; s.autos.push({ id: uid(), target: l && r() < 0.6 ? `tr/${t.id}/fx/${l.id}/mix` : r() < 0.3 ? 'master/vol' : `ch/${of(r, s.channels).id}/vol`, t: num(r, 8) * 16, l: 32, pts: [{ x: 0, y: 0.5, c: 0 }, { x: 32, y: two(r()), c: 0 }] }); },
  (s, r) => { const a = of(r, s.autos); if (!a) return; const x = num(r, 31) + 1, i = a.pts.findIndex(p => p.x > x); if (i > 0) a.pts.splice(i, 0, { x, y: two(r()), c: 0 }); if (r() < 0.4 && a.pts.length > 2) a.pts.splice(1, 1); a.pts[0]!.y = two(r()); },
  (s, r) => { s.sections.push({ id: uid(), name: 'S', t: num(r, 20) * 16, l: 16 }); s.sections.sort((a, b) => a.t - b.t); if (r() < 0.3) s.sections.splice(num(r, s.sections.length), 1); },
  (s, r) => { s.bpm = 60 + num(r, 100); s.swing = two(r()); s.key = num(r, 12); s.scale = of(r, ['minor', 'major']); if (r() < 0.3) s.pads = ['a', 'b'].slice(num(r, 2)); else if (r() < 0.3) delete s.pads; },
  (s, r) => { (s.marks ??= []).push({ id: uid(), t: num(r, 90), e: '🔥', by: 'Anna' }); if (r() < 0.3) s.marks.shift(); },
];
export const edits = EDITS.length;
/** One edit, put through the same steps as in the app. which: the kind, or any. */
export const edit = (s: Song, r: Rand, which = num(r, EDITS.length)): Song => withIds(produce(s, d => { EDITS[which]!(d as Song, r); }), s);
export const start = (r: Rand, n = 30): Song => { let s = withIds(newSong('Test')); for (let i = 0; i < n; i++) s = edit(s, r); return s; };
/** The song as plain data, with what has no order sorted, to compare two of them. */
export function flat(s: Song): unknown {
  const o = JSON.parse(JSON.stringify(s)); if (!o.marks?.length) delete o.marks; for (const p of o.patterns) for (const l of Object.values(p.notes) as { id: string }[][]) l.sort((a, b) => (a.id < b.id ? -1 : 1));
  const keys = (x: any): any => (Array.isArray(x) ? x.map(keys) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map(k => [k, keys(x[k])])) : x); return keys(o);
}
