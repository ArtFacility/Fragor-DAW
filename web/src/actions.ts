// What the Song room can do to a song.
import { FX, INST, defOf, defaults, fromUnit, toUnit } from '../../engine/defs.ts';
import { addSoft } from '../../engine/maker.ts';
import { COLORS, ROOT, channel, fx, inst, pattern, track, uid } from '../../engine/song.ts';
import type { Fx, FxType, Instrument, Note, Pattern, Song } from '../../engine/types.ts';
import { parseMidi } from '../../engine/midi.ts';
import { tap } from './audio.ts';
import { drumKind } from './hints.ts';
import { doc, edit, itemOf, lib, setPref, songLen, toast, ui } from './store.ts';
import { GMDRUMS, PRESETS } from './presets.ts';
import type { Sound } from './ui.tsx';

export const isDrum = (i: Instrument) => i.type === 'drum' || (i.type === 'sample' && !i.cuts && itemOf(i.sample)?.kind === 'sound' && !i.p.loop);
/** Its keys are different sounds: a recorded drum kit, or a recording cut in slices. */
export const isKit = (i: Instrument) => !!i.cuts?.length || (i.type === 'multi' && itemOf(i.sample)?.data?.bank === 128);
/** What a key of a kit plays, if anything. */
export const keyPlays = (i: Instrument, k: number) => (i.cuts ? (k >= ROOT && k < ROOT + i.cuts.length ? `Slice ${k - ROOT + 1}` : undefined) : GMDRUMS[k]);
export const instName = (i: Instrument) => i.label ?? itemOf(i.sample)?.name ?? INST[i.type].name;
const next = (names: string[], base: string) => { let n = names.includes(base) ? 2 : 1; while (names.includes(`${base} ${n}`)) n++; return `${base} ${n}`; };

export function newPattern(copy = false) {
  const s = doc.v.song, cur = s.patterns.find(p => p.id === ui.v.pat), p: Pattern = copy && cur ? { ...structuredClone(cur), id: uid(), name: next(s.patterns.map(x => x.name), cur.name.replace(/ \d+$/, '')) } : pattern(next(s.patterns.map(x => x.name), 'Pattern'), COLORS[s.patterns.length % COLORS.length]!, cur?.len ?? 16);
  const with1 = ui.v.simple && !copy; if (with1) p.notes[ui.v.ch] = []; // simple mode: the same instrument, with the list open for another
  edit(d => { const i = d.patterns.findIndex(x => x.id === ui.v.pat); d.patterns.splice(copy ? i + 1 : d.patterns.length, 0, p); }); ui.set({ pat: p.id, ...(with1 ? { pick: true } : {}) });
}
export const removePattern = (id: string) => edit(d => { if (d.patterns.length < 2) { d.patterns[0]!.notes = {}; return; } d.patterns = d.patterns.filter(p => p.id !== id); for (const t of d.tracks) t.clips = t.clips.filter(c => c.p !== id); });
/** Gives one clip its own copy of the pattern it plays. */
export function makeUnique(tr: string, clip: string) { const s = doc.v.song, c = s.tracks.find(t => t.id === tr)?.clips.find(x => x.id === clip), p = s.patterns.find(x => x.id === c?.p); if (!p) return; const n = { ...structuredClone(p), id: uid(), name: next(s.patterns.map(x => x.name), p.name.replace(/ \d+$/, '')) }; edit(d => { d.patterns.push(n); d.tracks.find(t => t.id === tr)!.clips.find(x => x.id === clip)!.p = n.id; }); ui.set({ pat: n.id }); }

/** Hi-hats of a kit cut each other off, unless the user says otherwise. */
const hats = (name: string, i: Instrument) => /(closed|open|pedal|chip) hat/i.test(name) || (i.type === 'multi' && itemOf(i.sample)?.data?.bank === 128);
export const kickOf = (s: Song) => s.channels.find(c => isDrum(c.inst) && drumKind(c) === 'kick') ?? s.channels.find(c => /kick|boom/i.test(c.name));
/** A ducker has to listen to a channel that is there. */
const aim = (s: Song, l: Fx[]) => { for (const f of l) if (f.type === 'duck' && !s.channels.some(c => c.id === f.src)) { const k = kickOf(s); if (k) f.src = k.id; else delete f.src; } return l; };
/** Remembers what was used, for the top of the browser. */
export const used = (key?: string) => { if (key) setPref('recent', [key, ...(lib.v.prefs.recent ?? []).filter(k => k !== key)].slice(0, 10)); };
const own = (l: Fx[]) => l.map(f => ({ ...structuredClone(f), id: uid() }));
const full = (i: Instrument) => ({ ...defaults(INST[i.type].defs), ...i.p }), close = (a: Record<string, number>, b: Record<string, number>) => Object.keys(a).every(k => Math.abs(a[k]! - (b[k] ?? NaN)) < 1e-9);
const sameFx = (a: Fx[], b: Fx[]) => a.length === b.length && a.every((f, i) => f.type === b[i]!.type && f.on === b[i]!.on && close({ ...defaults(FX[f.type].defs), ...f.p }, { ...defaults(FX[f.type].defs), ...b[i]!.p }));
const sameMore = (a: Instrument, b: Instrument) => (a.more?.length ?? 0) === (b.more?.length ?? 0) && (a.more ?? []).every((m, i) => { const n = b.more![i]!; return m.inst.type === n.inst.type && m.vol === n.vol && m.pan === n.pan && m.tune === n.tune && !m.off === !n.off && close(full(m.inst), full(n.inst)); });
/** The saved instrument behind a channel, and whether the channel sounds different by now. */
export function savedOf(c: { from?: string; inst: Instrument; fx: Fx[] }) { const item = c.from ? itemOf(c.from) : undefined; if (!item || item.deleted || !item.data?.inst) return null; const d = item.data as { inst: Instrument; fx: Fx[] }; return { item, changed: d.inst.type !== c.inst.type || d.inst.sample !== c.inst.sample || String(d.inst.cuts ?? '') !== String(c.inst.cuts ?? '') || !close(full(d.inst), full(c.inst)) || !sameMore(d.inst, c.inst) || !sameFx(d.fx, c.fx) }; }

function makeChannel(s: Sound) { const c = channel(s.name, structuredClone(s.inst), (s.from && itemOf(s.from)?.data?.color) || COLORS[doc.v.song.channels.length % COLORS.length]!); if (s.fx) c.fx = aim(doc.v.song, own(s.fx)); if (s.from) c.from = s.from; if (hats(s.name, s.inst)) c.cut = 1; else if (s.inst.cuts) c.cut = -1; return c; }
export function addChannel(s: Sound) { const c = makeChannel(s); used(s.key); edit(d => { d.channels.push(c); }); ui.set({ ch: c.id }); return c.id; }
/** Puts another sound on a channel. Its notes and volume stay, and so do its effects, unless the sound brings its own. */
export function putSound(d: Song, ch: string, { name, inst: i, fx: fxs, from }: Sound) {
  const c = d.channels.find(x => x.id === ch); if (!c) return; const plain = c.name === c.inst.label || INST[c.inst.type].name === c.name; if (plain || c.name === itemOf(c.inst.sample)?.name) c.name = name; if (hats(name, i)) c.cut ??= 1; else if (i.cuts) c.cut ??= -1; if (fxs) c.fx = aim(d, own(fxs)); else if (c.from) { const was = itemOf(c.from)?.data?.fx; if (was && sameFx(was, c.fx)) c.fx = []; } // they came with the sound that goes
  c.inst = structuredClone(i); if (from) c.from = from; else delete c.from; d.autos = d.autos.filter(a => { const t = a.target.split('/'); return t[0] !== 'ch' || t[1] !== ch || (t[2] === 'p' ? INST[i.type].defs.some(k => k.k === t[3]) : t[2] !== 'fx' || c.fx.some(f => f.id === t[3])); });
}
/** What a pattern plays: its drums together, and each other channel by itself. A channel listed without notes counts when nothing else does. */
export function partsOf(s: Song, pat: string): { id: string; name: string; chans: string[] }[] {
  const p = s.patterns.find(x => x.id === pat); if (!p) return []; const l = s.channels.filter(c => p.notes[c.id]), full = l.filter(c => p.notes[c.id]!.length), use = full.length ? full : l.slice(0, 1), drums = use.filter(c => isDrum(c.inst));
  return [...(drums.length ? [{ id: drums[0]!.id, name: 'Drums', chans: drums.map(c => c.id) }] : []), ...use.filter(c => !isDrum(c.inst)).map(c => ({ id: c.id, name: c.name, chans: [c.id] }))];
}
/** Simple mode: gives the pattern another instrument, in one step of undo. Other patterns with the old one keep it, and notes never move between drums and an instrument with keys: then the new sound gets a pattern of its own. */
export function giveInst(x: Sound) {
  const s = doc.v.song, cur = s.channels.find(c => c.id === ui.v.ch), p = s.patterns.find(q => q.id === ui.v.pat); if (!cur || !p) return; used(x.key);
  const drum = isDrum(x.inst), was = isDrum(cur.inst), written = s.channels.some(c => isDrum(c.inst) === was && p.notes[c.id]?.length), row = drum ? s.channels.find(c => isDrum(c.inst) && c.name === x.name) : undefined, // row: a drum that is there already
    title = drum ? 'Drums' : x.name, names = s.patterns.map(q => q.name), own = drum !== was && written ? pattern(names.includes(title) ? next(names, title) : title, COLORS[s.patterns.length % COLORS.length]!, p.len) : undefined;
  if (!drum && !was && !s.patterns.some(q => q.id !== p.id && q.notes[cur.id])) { edit(d => { putSound(d, cur.id, x); d.channels.find(c => c.id === cur.id)!.name = x.name; d.patterns.find(q => q.id === p.id)!.notes[cur.id] ??= []; }); return; }
  const c = row ?? makeChannel(x); edit(d => {
    if (!row) d.channels.push(c); if (own) d.patterns.push({ ...own, notes: { [c.id]: [] } }); else { const q = d.patterns.find(q => q.id === p.id)!; if (drum === was && !drum) { q.notes[c.id] = q.notes[cur.id] ?? []; delete q.notes[cur.id]; } else { if (drum !== was) for (const o of s.channels) if (isDrum(o.inst) === was && !q.notes[o.id]?.length) delete q.notes[o.id]; q.notes[c.id] ??= []; } }
  }); ui.set({ ch: c.id, ...(own ? { pat: own.id } : {}) }); if (own) toast(`"${own.name}" is a pattern of its own, so ${p.name} keeps its notes.`);
}
export const swapInst = (ch: string, s: Sound) => { used(s.key); edit(d => putSound(d, ch, s)); };
const FIXED = ['root', 'start', 'end', 'loop', 'rev', 'kind'];
/** Moves every knob a little, or (wild) starts from a mix of two ready-made sounds of the same kind. */
export function shake(ch: string, wild: boolean) {
  const c = doc.v.song.channels.find(x => x.id === ch); if (!c) return; const { defs } = INST[c.inst.type], like = PRESETS.flatMap(g => g.items).map(x => x.inst).filter(x => x.type === c.inst.type && (x.type !== 'drum' || x.p.kind === c.inst.p.kind)), any = () => like[Math.floor(Math.random() * like.length)]?.p ?? c.inst.p, a = any(), b = any(), by = wild ? 0.22 : 0.09, p = { ...c.inst.p };
  for (const d of defs) { if (FIXED.includes(d.k)) continue; const from = wild ? (Math.random() < 0.5 ? a : b)[d.k] ?? d.def : p[d.k] ?? d.def; p[d.k] = d.opts ? (wild && Math.random() < 0.15 ? Math.floor(Math.random() * d.opts.length) : from) : d.k === 'oct' ? Math.round(from) : fromUnit(d, Math.min(1, Math.max(0, toUnit(d, from) + (Math.random() + Math.random() - 1) * by))); }
  edit(d => { const i = d.channels.find(x => x.id === ch)!.inst; const { soft, p: was } = i; i.p = p; if (soft) { if (wild) i.soft = addSoft({ type: i.type, p }).soft!; else for (const k in soft) { const x = defs.find(q => q.k === k); if (x) soft[k] = fromUnit(x, Math.min(1, Math.max(0, toUnit(x, soft[k]!) + toUnit(x, p[k] ?? x.def) - toUnit(x, was[k] ?? x.def)))); } } if (wild) { delete i.gain; delete i.more; } }); if (!ui.v.playing) void tap(ch, ROOT, 0.8, undefined, 500);
}
export const removeChannel = (id: string) => edit(d => { if (d.channels.length < 2) return; d.channels = d.channels.filter(c => c.id !== id); for (const p of d.patterns) delete p.notes[id]; d.autos = d.autos.filter(a => !a.target.startsWith(`ch/${id}/`)); });
export const copyChannel = (id: string) => { const n = uid(); edit(d => { const i = d.channels.findIndex(c => c.id === id), c = structuredClone(doc.v.song.channels[i]!); c.id = n; c.name += ' 2'; for (const f of c.fx) f.id = uid(); d.channels.splice(i + 1, 0, c); for (const p of d.patterns) if (p.notes[id]) p.notes[n] = structuredClone(doc.v.song.patterns.find(x => x.id === p.id)!.notes[id]!); }); ui.set({ ch: n }); };
export function toggleStep(ch: string, t: number) {
  const s = doc.v.song, p = s.patterns.find(x => x.id === ui.v.pat); if (!p) return; const has = p.notes[ch]?.some(n => Math.floor(n.t + 0.001) === t);
  edit(d => { const q = d.patterns.find(x => x.id === p.id)!; q.notes[ch] = has ? q.notes[ch]!.filter(n => Math.floor(n.t + 0.001) !== t) : [...(q.notes[ch] ?? []), { t, d: 1, k: ROOT, v: 0.8 }]; }); if (!has && !ui.v.playing) void tap(ch, ROOT);
}
export const setNotes = (ch: string, f: (n: Note[]) => Note[], key = '') => edit(d => { const p = d.patterns.find(x => x.id === ui.v.pat); if (p) { const n = f(p.notes[ch] ?? []); if (n.length) p.notes[ch] = n; else delete p.notes[ch]; } }, key);

/** Where a chain of effects lives: ch/<id>, tr/<id>, send/<n> or master. */
export function chainOf(s: Song, at: string): { fx: Fx[]; vol: number; name: string } | undefined { const [k, id] = at.split('/'); return k === 'ch' ? s.channels.find(c => c.id === id) : k === 'tr' ? s.tracks.find(t => t.id === id) : k === 'send' ? s.sends[+id!] : s.master; }
export const addFx = (at: string, t: FxType) => { used('f:' + t); if (at.startsWith('ch/')) ui.set({ sound: true }); edit(d => { const kind: Record<string, number> = t === 'reverb' ? { kind: 2 } : {}; chainOf(d, at)?.fx.push(...aim(d, [fx(t, { ...(at.startsWith('send/') && t !== 'duck' ? { mix: 1 } : {}), ...kind })])); }); const k = t === 'duck' ? kickOf(doc.v.song) : undefined; toast(t !== 'duck' ? `${FX[t].name} added to ${chainOf(doc.v.song, at)?.name}.` : k ? `${chainOf(doc.v.song, at)?.name} now dips whenever ${k.name} plays.` : 'Choose which channel it should dip for.'); };
export const typeOf = (kind: string, id: string, f?: string) => { const s = doc.v.song; return f ? chainOf(s, kind === 'master' ? 'master' : `${kind}/${id}`)?.fx.find(x => x.id === f)?.type : s.channels.find(c => c.id === id)?.inst.type; };
export function targetName(t: string): string { const s = doc.v.song, a = t.split('/'); if (a[0] === 'master') a.splice(1, 0, ''); const at = a[0] === 'master' ? 'master' : a[0] + '/' + a[1], d = defOf(t, typeOf), f = a[2] === 'fx' ? FX[typeOf(a[0]!, a[1]!, a[3]) as FxType]?.name + ' ' : ''; return `${chainOf(s, at)?.name ?? '?'}: ${f}${(d?.name ?? 'gone').toLowerCase()}`; }
/** Adds a lane that drives a knob, starting flat at the knob's present value. */
export function automate(target: string, value: number) {
  const s = doc.v.song, d = defOf(target, typeOf); if (!d) return; if (s.autos.some(a => a.target === target)) { toast('This knob already has a lane, under the tracks in the Playlist.'); return; }
  const sec = s.sections.find(x => x.id === ui.v.section), t = sec?.t ?? 0, l = sec?.l ?? songLen(s), y = toUnit(d, value); edit(q => { q.autos.push({ id: uid(), target, t, l, pts: [{ x: 0, y, c: 0 }, { x: l, y, c: 0 }] }); }); toast(`${targetName(target)} has a lane under the tracks in the Playlist. Click its line there to add points.`);
}
export const placeClip = (tr: string, pid: string, t: number) => edit(d => { const p = d.patterns.find(x => x.id === pid), k = d.tracks.find(x => x.id === tr); if (!p || !k || k.clips.some(c => c.t === t && c.p === pid)) return; k.clips.push({ id: uid(), p: pid, t, l: Math.max(1, p.len), o: 0 }); });
export const addTrack = () => { const n = doc.v.song.tracks.length, t = track('Track ' + (n + 1), COLORS[n % COLORS.length]!); edit(d => { d.tracks.push(t); }); ui.set({ track: t.id }); };

const GM = ['Piano', 'Bells', 'Organ', 'Guitar', 'Bass', 'Strings', 'Ensemble', 'Brass', 'Reed', 'Pipe', 'Lead', 'Pad', 'Effect', 'World', 'Percussion', 'Sound effect'];
const near: Instrument[] = [['fm', { ratio: 1, index: 1.8, d: 2.2 }], ['fm', { ratio: 3.5, d: 3 }], ['fm', { ratio: 2, ik: 1, s: 1 }], ['fm', { ratio: 1, index: 3, d: 1 }], ['sub', { cut: 700, oct: -1 }], ['sub', { a: 0.1, det: 14, wide: 0.8 }], ['sub', { a: 0.2, det: 18, wide: 0.9 }], ['sub', { a: 0.04, cut: 900, env: 2.6 }], ['sub', { w1: 1, cut: 1800, mix: 0.2 }], ['sub', { w1: 3, w2: 2, mix: 0.2, noise: 0.05 }], ['chip', { duty: 0.3, vib: 0.2 }], ['sub', { a: 0.5, r: 1.2, cut: 1300, det: 16, wide: 0.9 }], ['fm', { ratio: 7, d: 2 }], ['fm', { ratio: 4, d: 0.6 }], ['drum', { kind: 4 }], ['sub', { noise: 1 }]].map(([t, p]) => inst(t as 'fm', p as Record<string, number>));
/** Turns a MIDI file into channels and one pattern per part, placed on tracks of their own. */
export function midiSong(buf: ArrayBuffer, name: string, base: Song, find?: (bank: number, prog: number) => Instrument | undefined): Song {
  const m = parseMidi(buf), s: Song = { ...base, name, bpm: Math.min(300, Math.max(20, m.bpm)), channels: [], patterns: [], tracks: [], autos: [], sections: [] };
  const DR: [number[], string, Record<string, number>][] = [[[35, 36], 'Kick', { kind: 0 }], [[37, 38, 40], 'Snare', { kind: 1 }], [[39], 'Clap', { kind: 3 }], [[42, 44], 'Closed hat', { kind: 2, decay: 0.12 }], [[41, 43, 45, 47, 48, 50], 'Toms', { kind: 4 }], [[], 'Cymbals', { kind: 2, decay: 1.2 }]];
  m.tracks.forEach((t, i) => {
    const color = COLORS[i % COLORS.length]!, kit = t.ch === 9 ? find?.(128, t.prog) : undefined, end = Math.max(16, Math.ceil(Math.max(...t.notes.map(n => n.t + n.d)) / 16) * 16), title = t.name.trim().slice(0, 40) || (t.ch === 9 ? 'Drums' : GM[t.prog >> 3]!), p = pattern(title, color, end), k = { ...track(title, color), vol: Math.min(1.25, 0.8 * (t.vol / 0.787) ** 2), pan: t.pan }; // MIDI's usual 100 is our usual 0.8
    if (t.ch === 9 && !kit) for (const [keys, n, pr] of DR) { const ns = t.notes.filter(x => (keys.length ? keys.includes(x.k) : !DR.some(q => q[0].includes(x.k)))); if (!ns.length) continue; const c = channel(n, inst('drum', pr, n), color); s.channels.push(c); p.notes[c.id] = ns.map(x => ({ ...x, k: n === 'Toms' ? ROOT + Math.round((x.k - 45) * 1.4) : ROOT })); }
    else { const i2 = kit ?? find?.(0, t.prog) ?? near[t.prog >> 3]!, c = channel(title, structuredClone(i2), color); s.channels.push(c); p.notes[c.id] = t.notes; }
    k.clips = [{ id: uid(), p: p.id, t: 0, l: end, o: 0 }]; s.patterns.push(p); s.tracks.push(k);
  });
  void defaults; return s;
}
