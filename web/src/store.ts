import { Store } from './tiny.ts';
export { Store };
import { rightIn, visiting } from './about.ts';
import { produce, setAutoFreeze } from 'immer';
import { kept, api, Conflict, drafts, SignedOut, type FileRef, type Item, type Prefs, type Req } from './api.ts';
import type { PlayMode, Song } from '../../engine/types.ts';
import { withIds } from '../../engine/ops.ts';
import { migrate, newSong } from '../../engine/song.ts';
import { History } from '../../engine/sync.ts';

setAutoFreeze(false);
/** What a session with others adds (live.ts). may: whether this change is allowed. local: a change was made here. goto: asked before another song opens; false if live.ts sees to it. saves: the server saves the song. items: the sounds of the session. file: fetches one of them. copy: how a guest keeps a copy. settle: saves what is open before joining. */
export const together = { may: null as ((old: Song, now: Song, trying: boolean) => boolean) | null, local: null as ((old: Song, now: Song) => void) | null, goto: null as ((to: { id?: string; song?: Song }) => Promise<boolean>) | null, saves: false, items: [] as Item[], file: null as ((i: Item, f: FileRef) => Promise<ArrayBuffer>) | null, copy: null as (() => Promise<unknown>) | null, settle: () => saveNow() };

// ---- What is on screen ----
export type Tab = 'track' | 'mixer' | 'game';
export type RollTool = 'draw' | 'paint' | 'select' | 'cut';
export type Room = 'patterns' | 'playlist' | 'effects' | 'instruments' | 'library';
export type Focus = '' | 'playlist' | 'roll';
const saved = (() => { try { return JSON.parse(localStorage.getItem(kept('fragor')) ?? '{}'); } catch { return {}; } })();
export const ui = new Store({
  room: (saved.room ?? 'patterns') as Room, pat: '', ch: '', track: '', tab: (saved.tab ?? 'mixer') as Tab, tray: saved.tray ?? true, focus: '' as Focus, section: '', looping: false, back: '', // looping: the chosen section repeats. back: the bar a pattern was opened from
  mode: (saved.room === 'playlist' ? 'song' : 'pattern') as 'pattern' | 'section' | 'song', playing: false, page: 0, keys: false, ghosts: saved.ghosts ?? true, ghostPats: (saved.ghostPats ?? []) as string[], ghostAll: (saved.ghostAll ?? false) as boolean, hearGhosts: (saved.hearGhosts ?? false) as boolean, browse: (saved.browse ?? 'sounds') as 'sounds' | 'patterns', savePat: '', wizard: false, sing: false, about: false, softEnd: false, hearing: '', asSaved: false, // browse: the half of the browser panel that is open. savePat: the pattern being saved to the library. hearing: the saved one that sounds. asSaved: it keeps its key when it is put into the song
  rollRows: (saved.rollRows ?? 'all') as 'all' | 'scale' | 'used', drumRows: (saved.drumRows ?? true) as boolean, rollTool: 'draw' as RollTool, hints: (saved.hints ?? true) as boolean, scaleLock: saved.scaleLock ?? false, metro: false, octave: 4, recording: false, countIn: (saved.countIn ?? true) as boolean, tidy: (saved.tidy ?? 1) as number, midi: (saved.midi ?? false) as boolean, figStyle: (saved.figStyle ?? 'Chiptune') as string, // tidy: the grid recorded notes are moved to, 0 for none
  places: (saved.places ?? {}) as Record<string, { pat: string; ch: string }>, seen: (saved.seen ?? 0) as number, welcome: false, sheet: false, // places: what was open in each song. seen: when Fragor was last used. sheet: the shortcuts are shown
  shelves: (saved.shelves ?? ['Favourites', 'Recently used', 'My instruments', 'Drums']) as string[], picker: false, plugins: null as string | null, // plugins: the window for plugins is open, for this recorded instrument or '' for a new one. shelves: which of the browser panel are unfolded, and (Main/Sub) which smaller ones are folded. picker: the big window with all sounds is open
  simple: (saved.simple ?? false) as boolean, pick: false, sound: (saved.sound ?? false) as boolean, // simple: one instrument per pattern, and only the notes in sight. pick: its list of instruments is open. sound: the knobs of the channel are shown
  side: saved.side ?? true, sideTab: (saved.sideTab ?? 'patterns') as 'patterns' | 'effects', trayH: saved.trayH ?? 290, rollH: (saved.rollH === Math.max(260, Math.round(innerHeight * 0.52)) ? 0 : saved.rollH ?? 0) as number, zoom: saved.zoom ?? 5, rollSnap: saved.rollSnap ?? 1, listSnap: saved.listSnap ?? 4, songId: saved.songId ?? '', toast: '' as string, toastKind: '' as '' | 'bad', answer: null as Req | null, todoAt: null as { while: string | null; show: string | null } | null, project: (saved.project ?? null) as string | null, versions: false, elsewhere: false, songBefore: (saved.songBefore ?? '') as string, myName: (saved.myName ?? '') as string, // project: what the picker shows, null for all. todoAt: another project was picked in the to-do list, while this one was open. versions: the list of older ones is open. elsewhere: the browser panel also shows sounds of other projects. songBefore: the song that was open before a session
  trying: null as { ch: string; name: string; key: string; seed?: number; from?: number } | null, // trying: a sound put on a channel for a listen, or (key: bar) the next bar of notes
});
const KEEP = ['shelves', 'project', 'songBefore', 'myName', 'simple', 'sound', 'side', 'sideTab', 'trayH', 'rollH', 'tab', 'tray', 'zoom', 'rollSnap', 'listSnap', 'songId', 'ghosts', 'ghostPats', 'ghostAll', 'hearGhosts', 'browse', 'rollRows', 'drumRows', 'hints', 'scaleLock', 'countIn', 'tidy', 'midi', 'figStyle', 'places', 'seen'] as const; let wrote = '';
ui.sub(() => { const t = JSON.stringify({ ...Object.fromEntries(KEEP.map(k => [k, ui.v[k]])), room: ui.v.room }); if (t !== wrote) localStorage.setItem(kept('fragor'), (wrote = t)); });
/** What Play plays: the room decides. Patterns plays the pattern, Playlist the song or the section being looped. */
export const roomMode = () => (ui.v.room === 'patterns' ? 'pattern' as const : ui.v.room === 'playlist' ? (ui.v.looping && ui.v.section ? 'section' as const : 'song' as const) : ui.v.mode);
export function go(room: Room, back = '') { ui.set({ room, focus: '', back }); ui.set({ mode: roomMode() }); }
export const loopSection = (id: string) => { const off = ui.v.looping && ui.v.section === id; ui.set({ section: id, looping: !off, mode: off ? 'song' : 'section' }); };
let toastT = 0;
export function toast(t: string, bad = false) { ui.set({ toast: t, toastKind: bad ? 'bad' : '' }); clearTimeout(toastT); toastT = window.setTimeout(() => ui.set({ toast: '' }), bad ? 9000 : 3500); }
export const oops = (e: unknown) => { console.error(e); toast(e instanceof Error ? e.message : String(e), true); };

// ---- The library ----
export const lib = new Store({ items: [] as Item[], requests: [] as Req[], prefs: {} as Prefs, ready: false }); let prefsAt = 0;
export async function refresh() { if (visiting()) return; const at = prefsAt, l = await api.library(); lib.set(v => ({ ...l, prefs: at === prefsAt ? l.prefs : v.prefs, ready: true })); const now = itemOf(doc.v.item?.id); if (now && doc.v.item && now.rev === doc.v.item.rev && now.project !== doc.v.item.project) { history.foreign([['set', 'project', now.project]]); doc.set(v => ({ item: now, song: { ...v.song, project: now.project } })); } }
let prefT: Partial<Record<keyof Prefs, number>> = {};
/** Changes a preference here at once, and on the server a moment later. */
export function setPref<K extends keyof Prefs>(k: K, v: Prefs[K]) { prefsAt++; lib.set(l => ({ prefs: { ...l.prefs, [k]: v } })); clearTimeout(prefT[k]); if (!visiting()) prefT[k] = window.setTimeout(() => { api.pref(k, lib.v.prefs[k]).catch(oops); }, 300); }
export const putItem = (i: Item) => lib.set(v => ({ items: [i, ...v.items.filter(x => x.id !== i.id)] }));
export const itemOf = (id?: string) => lib.v.items.find(i => i.id === id) ?? together.items.find(i => i.id === id);
export const projects = (items: Item[]) => [...new Set([...items.filter(i => !i.deleted).map(i => i.project), ...(lib.v.prefs.projects ?? [])].filter(Boolean))].sort((a, b) => a.localeCompare(b));

// ---- The open song: edits, undo, saving ----
type SaveState = 'saved' | 'dirty' | 'saving' | 'offline' | 'signedout';
export const doc = new Store({ song: newSong('New song'), item: null as Item | null, save: 'saved' as SaveState, savedAt: 0, canUndo: false, canRedo: false });
export const history = new History(); let lastKey = '', lastT = 0, timer = 0, draftT = 0, busy: Promise<void> | null = null, changes = 0, since = 0;
export const useSong = <R,>(f: (s: Song) => R) => doc.use(v => f(v.song));

/** Changes the song. Edits with the same key within a second count as one step of undo, so a knob drag is one step. So is one take of recording, however long. */
export function edit(fn: (s: Song) => void, key = '') {
  const old = doc.v.song, song = withIds(produce(old, d => { fn(d as Song); }), old); if (song === old || !may(old, song)) return; const t = Date.now(); if (ui.v.trying) ui.set({ trying: null });
  if (!key || key !== lastKey || (t - lastT > 1000 && !key.startsWith('rec:'))) history.remember(old); else history.forgetRedo(); lastKey = key; lastT = t; put(song);
}
const may = (old: Song, now: Song, trying = false) => (together.may ? together.may(old, now, trying) : !doc.v.item || rightIn(old.project) !== 'view' || (toast('You may look at this project, not change it. Save a copy to try things out.', true), false));
function put(song: Song) { const old = doc.v.song; changes++; doc.set(v => ({ song, save: together.saves ? v.save : v.save === 'signedout' || v.save === 'offline' ? v.save : 'dirty', canUndo: history.canUndo, canRedo: history.canRedo })); together.local?.(old, song); if (!together.saves) keep(); fixSelection(); }
/** The song as others changed it. Our own undo is not touched. */
export function take(song: Song) { if (song !== doc.v.song) { doc.set({ song, canUndo: history.canUndo, canRedo: history.canRedo }); fixSelection(); } }
/** Tries something out: each call starts again from the song as it was before the first. It is one step of undo. */
export function trial(t: NonNullable<typeof ui.v.trying>, fn: (s: Song) => void) { const first = !ui.v.trying, base = first ? doc.v.song : history.before() ?? doc.v.song, song = withIds(produce(base, d => { fn(d as Song); }), base); if (!may(doc.v.song, song, true)) return; if (first) { history.remember(base); lastKey = ''; } ui.set({ trying: t }); put(song); }
/** The song without what is being tried. */
export const trialBase = () => (ui.v.trying ? history.before() ?? doc.v.song : doc.v.song);
export const keepTrial = () => ui.set({ trying: null });
export function dropTrial() { if (!ui.v.trying) return; ui.set({ trying: null }); put(history.drop(doc.v.song)); }
/** Takes a finished song as one step, or (dirty) only has it saved. */
export function adopt(song: Song, dirty = false) { if (!dirty) { if (song === doc.v.song || !may(doc.v.song, song)) return; history.remember(doc.v.song); lastKey = ''; } put(song); }
const back = (s: { song: Song; kept: boolean } | null) => { ui.set({ trying: null }); lastKey = ''; if (!s || !may(doc.v.song, s.song)) { doc.set({ canUndo: history.canUndo, canRedo: history.canRedo }); return; } put(s.song); if (s.kept) toast('Part of this stays: somebody else has worked on it since.'); };
export const doUndo = () => back(history.undo(doc.v.song));
export const doRedo = () => back(history.redo(doc.v.song));

function draft() { const { song, item } = doc.v; return drafts.put({ id: item?.id ?? 'new', rev: item?.rev ?? 0, name: song.name, project: song.project, doc: song, at: Date.now() }).catch(() => {}); }
/** A new song that never reached the server before the window closed. */
export async function rescue() { const d = await drafts.get('new').catch(() => undefined); if (!d) return; const c = await api.create({ kind: 'song', name: d.name, project: d.project, doc: d.doc, data: facts(d.doc as Song) }); putItem(c); await drafts.del('new'); toast(`"${c.name}" had not been saved yet. It is in the library now.`); }
function keep() { clearTimeout(draftT); draftT = window.setTimeout(draft, 250); since ||= Date.now(); clearTimeout(timer); timer = window.setTimeout(() => void saveNow(), Math.max(0, Math.min(2000, since + 12000 - Date.now()))); } // at the latest 12 s after the first change
const facts = (s: Song) => ({ bpm: s.bpm, seconds: Math.max(0, ...s.tracks.flatMap(t => t.clips.map(c => c.t + c.l))) * 15 / s.bpm });

/** Saves if there is anything to save. Never throws: the state in the header says how it went. */
export async function saveNow(): Promise<void> {
  clearTimeout(timer); if (together.saves) return; if (busy) { await busy; if (doc.v.save === 'saved') return; } if (doc.v.save === 'saved') return;
  busy = (async () => {
    const { song, item } = doc.v, n = changes; since = 0; doc.set({ save: 'saving' }); clearTimeout(draftT); await draft();
    try {
      const body = { name: song.name, project: song.project, data: facts(song), doc: song };
      let next: Item;
      try { next = item ? await api.save(item.id, { ...body, rev: item.rev }) : await api.create({ ...body, kind: 'song' }); }
      catch (e) { if (!(e instanceof Conflict)) throw e; next = await api.create({ ...body, name: song.name + ' (this window)', kind: 'song' }); toast('This song was also changed in another window. Both are kept: this one is now "' + next.name + '".', true); if (doc.v.item === item) doc.set(v => ({ song: { ...v.song, name: next.name } })); void drafts.del(item!.id); }
      putItem(next); if (doc.v.item !== item) return; // another song was opened meanwhile
      doc.set({ item: next, save: n === changes ? 'saved' : 'dirty', savedAt: Date.now() }); ui.set({ songId: next.id }); if (!item) await drafts.del('new').catch(() => {}); if (n === changes) await drafts.del(next.id).catch(() => {}); else keep();
    } catch (e) { if (doc.v.item === item) { doc.set({ save: e instanceof SignedOut ? 'signedout' : 'offline' }); timer = window.setTimeout(() => void saveNow(), 15000); } }
  })(); await busy; busy = null;
}
function show(song: Song, item: Item | null, save: SaveState = 'saved') { if (ui.v.project !== null && song.project !== ui.v.project && (item || save === 'dirty')) ui.set({ project: song.project }); history.clear(); lastKey = ''; changes++; doc.set({ song, item, save, canUndo: false, canRedo: false, savedAt: item ? Date.parse(item.updated) : 0 }); const was = item && ui.v.places[item.id]; ui.set({ pat: song.patterns.find(p => p.id === was?.pat)?.id ?? song.patterns[0]?.id ?? '', ch: song.channels.find(c => c.id === was?.ch)?.id ?? song.channels[0]?.id ?? '', page: 0, track: song.tracks[0]?.id ?? '', section: '', looping: false, back: '', trying: null, songId: item?.id ?? '' }); ui.set({ mode: roomMode() }); }
/** Shows the song of a session, or (null) an empty one after it. Nothing of it is saved from here. */
export function showShared(song: Song | null, item: Item | null) { clearTimeout(timer); clearTimeout(draftT); show(song ?? newSong('New song'), item); }
/** Saves the open song also if nothing changed, so the library has exactly what is on screen. */
export async function keepMine(): Promise<Item> { await saveNow(); const { song, item } = doc.v, body = { name: song.name, project: song.project, data: facts(song), doc: song }, i = item ? await api.save(item.id, { ...body, rev: item.rev }) : await api.create({ ...body, kind: 'song' }); putItem(i); doc.set({ item: i, save: 'saved', savedAt: Date.now() }); ui.set({ songId: i.id }); await drafts.del('new').catch(() => {}); return i; }
/** False if the current song could not be saved, so opening another would lose it. */
async function leave(): Promise<boolean> { await saveNow(); if (doc.v.save !== 'saved' && !doc.v.item) { toast('The current song is not saved yet. Sign in first.', true); return false; } return true; }
/** The library may have renamed a song or moved it to another project since it was saved. */
const as = (s: Song, i: Item): Song => ({ ...migrate(s), name: i.name, project: i.project || s.project });
export async function openSong(id: string): Promise<void> {
  if (together.goto && (doc.v.item?.id === id || !(await together.goto({ id })))) return;
  if (doc.v.item?.id === id || !(await leave())) return; const [{ item, doc: d }, dr] = await Promise.all([api.get(id), drafts.get(id).catch(() => undefined)]);
  if (dr && JSON.stringify(dr.doc) === JSON.stringify(d)) { await drafts.del(id); show(as(d as Song, item), item); return; } // saved after all, while the window was closing
  if (dr && dr.rev === item.rev) { show(migrate(dr.doc as Song), item, 'dirty'); keep(); toast('Restored changes that had not been saved.'); return; }
  if (dr) { const c = await api.create({ kind: 'song', name: dr.name + ' (unsaved copy)', project: dr.project, doc: dr.doc }); putItem(c); await drafts.del(id); toast(`Changes that were never saved are kept as "${c.name}".`); }
  show(as(d as Song, item), item);
}
export async function createSong(s: Song) { if (together.goto && !(await together.goto({ song: s }))) return; if (!(await leave())) return; show(s, null, 'dirty'); await saveNow(); }
export async function saveCopy() { if (together.copy) { await together.copy(); return; } const s = structuredClone(doc.v.song); s.name = s.name.replace(/ copy( \d+)?$/, '') + ' copy'; await saveNow(); const c = await api.create({ kind: 'song', name: s.name, project: s.project, doc: s, data: facts(s) }); putItem(c); toast(`Saved "${c.name}" in the library. You are still in the original.`); }
export const closeSong = (id: string) => { if (doc.v.item?.id === id) { clearTimeout(timer); clearTimeout(draftT); show(newSong('New song'), null); } };

/** Remembers the pattern and channel that were open, for each of the last songs. */
ui.sub(() => { const { songId: id, pat, ch, places: p } = ui.v; if (!id || !pat || doc.v.item?.id !== id || (p[id]?.pat === pat && p[id]?.ch === ch)) return; const { [id]: _, ...rest } = p; ui.set({ places: Object.fromEntries([[id, { pat, ch }], ...Object.entries(rest)].slice(0, 30)) }); });

function fixSelection() { const { song } = doc.v, u = ui.v, p: Partial<typeof u> = {}; if (!song.patterns.some(x => x.id === u.pat)) p.pat = song.patterns[0]?.id ?? ''; if (!song.channels.some(x => x.id === u.ch)) p.ch = song.channels[0]?.id ?? ''; if (u.track !== 'master' && !u.track.startsWith('send/') && !song.tracks.some(x => x.id === u.track)) p.track = song.tracks[0]?.id ?? ''; if (u.section && !song.sections.some(x => x.id === u.section)) { p.section = ''; p.looping = false; if (u.mode === 'section') p.mode = 'song'; } if (Object.keys(p).length) ui.set(p); }
export const songLen = (s: Song) => { const e = Math.max(0, ...s.tracks.flatMap(t => t.clips.map(c => c.t + c.l))); return Math.max(16, Math.ceil(e / 16) * 16); };
export function playMode(): PlayMode { const s = doc.v.song, u = ui.v, sec = s.sections.find(x => x.id === u.section); return u.mode === 'pattern' ? { kind: 'pattern', id: u.pat } : u.mode === 'section' && sec ? { kind: 'range', from: sec.t, to: sec.t + sec.l } : { kind: 'range', from: 0, to: songLen(s) }; }
window.addEventListener('beforeunload', e => { if (!together.saves && doc.v.save !== 'saved') { void draft(); void saveNow(); if (!doc.v.item) e.preventDefault(); } });
document.addEventListener('visibilitychange', () => { if (document.hidden) void saveNow(); });
