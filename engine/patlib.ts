// Patterns kept in the library. A saved pattern is a small song of its own: the channels it plays on and that one pattern, so everything that opens songs opens it too.
import { findKey } from './hints.ts';
import { newSong, uid, whole } from './song.ts';
import type { Channel, Note, Pattern, Song } from './types.ts';

/** What the lists show without opening a pattern. pic: its notes as a path, len wide and 24 high. sounds: what its instruments play from the library. */
export interface PatFacts { key: number; scale: string; len: number; bpm: number; chans: number; drums: boolean; pic: string }
const COLORLESS = (i: Channel['inst']) => { const { label: _, ...w } = whole(i); return w; }, sorted = (x: unknown): unknown => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)])) : x);
/** The same words for the same sound, whatever its channel is called. */
const print = (c: Channel) => JSON.stringify(sorted([COLORLESS(c.inst), c.fx.map(({ id: _, src: __, ...f }) => f), c.cut ?? 0]));

/** Cuts one pattern out of a song. key and scale: another key than the song's, when the notes clearly say so. */
export function cutOut(s: Song, pat: string, key = s.key, scale = s.scale): Song {
  const p = s.patterns.find(x => x.id === pat)!, chans = s.channels.filter(c => p.notes[c.id]?.some(n => n.t < p.len)), ids = new Set(chans.map(c => c.id));
  return structuredClone({ ...newSong(p.name), bpm: s.bpm, swing: s.swing, key, scale, channels: chans.map(c => ({ ...c, mute: false, solo: false, fx: c.fx.map(({ src, ...f }) => (src && ids.has(src) ? { ...f, src } : f)) })), patterns: [{ ...p, notes: Object.fromEntries(chans.map(c => [c.id, p.notes[c.id]!.filter(n => n.t < p.len)])) }], tracks: newSong('').tracks.slice(0, 1).map(t => ({ ...t, clips: [] })), autos: [], sections: [] });
}
/** The key the notes say, if they clearly say another than the one they are kept under. */
export function otherKey(notes: Note[], key: number, scale: string): { key: number; scale: 'major' | 'minor' } | null {
  if (notes.length < 6) return null; const [k] = findKey(notes); if (!k || k.sure < 0.05 || (k.key === key && k.scale === scale)) return null;
  const has = (root: number, sc: string) => { const set = sc === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10]; return notes.filter(n => set.includes((((n.k - root) % 12) + 12) % 12)).length / notes.length; }; return has(k.key, k.scale) > 0.94 ? { key: k.key, scale: k.scale } : null;
}

/** Semitones to another root, the shorter way: -5 to 6. */
export const way = (from: number, to: number) => { const d = (((to - from) % 12) + 12) % 12; return d > 6 ? d - 12 : d; };
/** Moves a note from one root and scale to another. The third step stays the third step; what was outside the scale keeps its distance to the step below it. */
export function carry(k: number, from: { key: number; scale: number[] }, to: { key: number; scale: number[] }): number {
  const up = way(from.key, to.key), a = from.scale, b = to.scale, rel = (((k - from.key) % 12) + 12) % 12; if (a.length === b.length && a.every((x, i) => x === b[i])) return k + up;
  let i = a.length - 1; while (i > 0 && a[i]! > rel) i--; const base = a[i]!, off = rel - base; let step = b[i]!; if (a.length !== b.length) { step = b[0]!; for (const x of b) if (Math.abs(x - base) < Math.abs(step - base)) step = x; }
  return k + up + step - base + (off && a.length === b.length ? Math.max(0, Math.min(off, (b[i + 1] ?? 12) - step - 1)) : off);
}

export interface Placing { scales: Record<string, number[]>; fixed: (c: Channel) => boolean; asSaved?: boolean; only?: string; color?: string }
/** Puts a saved pattern into a song (which it changes) as a new pattern, and returns the pattern's id. fixed: drums and kits, whose keys are different sounds. only: just the notes, on this channel. */
export function place(s: Song, saved: Song, o: Placing): string {
  const src = saved.patterns[0]!, from = { key: saved.key, scale: o.scales[saved.scale] ?? o.scales.chromatic! }, to = { key: s.key, scale: o.scales[s.scale] ?? o.scales.chromatic! }, notes: Record<string, Note[]> = {}, ids = new Map<string, string>(), made: Channel[] = [], names = new Set(s.patterns.map(p => p.name)); let name = src.name, n = 2; while (names.has(name)) name = `${src.name} ${n++}`;
  for (const c of saved.channels) {
    const l = src.notes[c.id]; if (!l?.length) continue; let id = o.only ?? '';
    if (!id) { const same = s.channels.find(x => ![...ids.values()].includes(x.id) && print(x) === print(c)); if (same) id = same.id; else { id = uid(); const taken = new Set(s.channels.map(x => x.name)); let nm = c.name, i = 2; while (taken.has(nm)) nm = `${c.name} ${i++}`; const x: Channel = { ...structuredClone(c), id, name: nm, mute: false, solo: false, fx: c.fx.map(f => ({ ...structuredClone(f), id: uid() })) }; s.channels.push(x); made.push(x); } }
    ids.set(c.id, id); const still = o.asSaved || o.fixed(c), seen = new Set<string>();
    notes[id] = [...(notes[id] ?? []), ...l.flatMap(({ id: _, ...x }) => { const k = still ? x.k : Math.min(127, Math.max(0, carry(x.k, from, to))), at = x.t + '/' + k; if (seen.has(at)) return []; seen.add(at); return [{ ...x, k }]; })];
  }
  for (const c of made) for (const f of c.fx) if (f.src) { const to = ids.get(f.src); if (to) f.src = to; else delete f.src; }
  const p: Pattern = { id: uid(), name, color: o.color ?? src.color, len: src.len, notes }; s.patterns.push(p); return p.id;
}
