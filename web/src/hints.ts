// Brings the suggestions of engine/hints.ts to the open song.
import { drumHints, drumOf, drumsOn, findKey, goOn, roleOf, type Ctx, type Hint, type Other } from '../../engine/hints.ts';
import type { Channel, Note, Pattern, Song } from '../../engine/types.ts';
import { isDrum, isKit } from './actions.ts';
import { SCALES } from './presets.ts';
import { doc, edit, oops, toast, trial, ui } from './store.ts';
import { NOTES } from './ui.tsx';

const beat = (c: Channel) => isDrum(c.inst) || isKit(c.inst); // no notes of the scale
export const keyTitle = (s: Song) => `${NOTES[s.key]} ${s.scale}`, scaleOf = (s: Song) => SCALES[s.scale] ?? SCALES.chromatic!;
/** What a line is judged against: the other channels of its pattern, and the ghosts the user chose to see. */
export function context(s: Song, p: Pattern, c: Channel, ghosts: Pattern[], all: boolean): Ctx {
  const others: Other[] = [], add = (q: Pattern, x: Channel, who: string) => { for (const n of q.notes[x.id] ?? []) if (n.t < q.len) for (let t = n.t; t < p.len; t += q.len) others.push({ ...n, t, who }); };
  for (const x of s.channels) if (x.id !== c.id && !x.mute && !beat(x)) add(p, x, x.name); for (const g of ghosts) for (const x of s.channels) if ((all || x.id === c.id) && !beat(x)) add(g, x, `${x.name} in ${g.name}`);
  const notes = p.notes[c.id] ?? []; return { key: s.key, scale: scaleOf(s), keyName: keyTitle(s), role: roleOf(notes, `${c.name} ${c.inst.label ?? ''}`), notes, others, len: p.len };
}
export const drumKind = (c: Channel) => drumOf(`${c.name} ${c.inst.label ?? ''}`, c.inst.p.kind);
export const drumSpots = (s: Song, p: Pattern, c: Channel): Hint[] => drumHints(drumKind(c), (p.notes[c.id] ?? []).map(n => n.t), s.channels.filter(x => x.id !== c.id && isDrum(x.inst)).flatMap(x => (p.notes[x.id] ?? []).map(n => ({ t: n.t, drum: drumKind(x) }))), p.len);

/** Writes the next bar after what is there, as a trial to keep or refuse. The pattern grows if it is full. */
export function continueThis(seed = 1) {
  const s = ui.v.trying?.key === 'bar' ? before! : doc.v.song, p = s.patterns.find(x => x.id === ui.v.pat), c = s.channels.find(x => x.id === ui.v.ch); if (!p || !c) return; const own = (p.notes[c.id] ?? []).filter(n => n.t < p.len); if (!own.length) { toast('Write a bar first: this goes on in its manner.'); return; }
  before = s; const start = (Math.floor(Math.max(...own.map(n => n.t)) / 16) + 1) * 16, len = Math.max(p.len, start + 16); if (len > 512) { oops(new Error('This pattern is as long as it can be.')); return; } const grown = { ...p, len }, ghosts = s.patterns.filter(x => ui.v.ghostPats.includes(x.id) && x.id !== p.id), notes: Note[] = beat(c) ? drumsOn(own, start, seed) : goOn(context(s, grown, c, ghosts, ui.v.ghostAll), start, seed);
  trial({ ch: c.id, name: `bar ${start / 16 + 1}`, key: 'bar', seed, from: start }, d => { const q = d.patterns.find(x => x.id === p.id)!, was = q.len; q.len = len; (q.notes[c.id] ??= []).push(...notes); if (len > was) for (const t of d.tracks) for (const k of t.clips) if (k.p === q.id && k.l === was && !k.o) k.l = Math.min(len, ...t.clips.filter(x => x !== k && x.t > k.t).map(x => x.t - k.t)); });
}
let before: Song | null = null;
/** The keys that everything written so far suggests. */
export const keysOf = (s: Song) => findKey(s.patterns.flatMap(p => s.channels.filter(c => !beat(c)).flatMap(c => p.notes[c.id] ?? [])));
export const setKey = (key: number, scale: string) => edit(d => { d.key = key; d.scale = scale; });
