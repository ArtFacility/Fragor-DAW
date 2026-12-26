// The browser's side of a live session (docs/MULTIPLAYER.md): the connection, the shared song, who is there, and
// sounds that travel along. The server's side is server/live.go.
import { apply, diff, type Step } from '../../engine/ops.ts';
import { migrate } from '../../engine/song.ts';
import { Replica } from '../../engine/sync.ts';
import { refusal, soundsIn, type May, type Role } from '../../engine/may.ts';
import type { PlayMode, Song } from '../../engine/types.ts';
import { visiting } from './about.ts';
import { api, kept, type Door, type FileRef, type Item } from './api.ts';
import { tidyAt } from './cursors.tsx';
import { fetchFile, mainFile } from './audio.ts';
import { adopt, doc, history, itemOf, keepMine, lib, oops, openSong, putItem, showShared, Store, take, toast, together, ui } from './store.ts';
import { saveSongFile, withSounds } from './songfile.ts';
import { confirmed } from './ui.tsx';

export interface Person { id: number; name: string; slot: number; role: Role; may: May; own: boolean; here: boolean; listen: boolean }
export interface Options { role: 'editor' | 'listener'; may: May; copy: boolean; locked: boolean }
export interface Line { by: number; name: string; text: string; t: number }
export interface Transport { playing: boolean; pos: number; at: number; mode?: PlayMode; by: number }
/** Where somebody is. r: room, p: pattern, c: channel, k: track; m: the mouse; s: what they have chosen; d: they are dragging. */
export interface At { r?: string; p?: string; c?: string; k?: string; f?: string; m?: [string, number, number] | null; s?: string[]; d?: boolean }
type State = 'off' | 'joining' | 'live' | 'lost' | 'over'; // lost: trying to come back. over: it ended, the song is still on screen
const ALL: May = { notes: true, arrange: true, instruments: true, mixer: true, automation: true };
export const COLORS = ['#F2A03D', '#4FB3F6', '#F06FA4', '#4FD1A5', '#B79CFF', '#F4695C', '#C9D64B', '#E9E4DA'], SHAPES = ['!M7 1.500L13 12.500H1z', '!M7 1.500a5.500 5.500 0 100 11 5.500 5.500 0 000-11z', '!M2 2h10v10H2z', '!M7 .8L13.200 7 7 13.200.8 7z', '!M7 1l1.900 3.900 4.200.600-3.100 3 .8 4.200L7 10.700l-3.800 2 .8-4.200L.9 5.500l4.200-.6z', '!M7 12.500C-1.500 7 2.500 0 7 3.800 11.500 0 15.500 7 7 12.500z', '!M5 1h4v4h4v4H9v4H5V9H1V5h4z', '!M4 1.500h6L13 7l-3 5.500H4L1 7z'], SHAPE_NAMES = ['triangle', 'circle', 'square', 'diamond', 'star', 'heart', 'cross', 'hexagon'];
export const party = new Store({ state: 'off' as State, me: 0, people: [] as Person[], opts: { role: 'editor', may: ALL, copy: true, locked: false } as Options, chat: [] as Line[], why: '', hostAway: 0, member: true, id: '', token: '', reactions: [] as string[], play: null as Transport | null, open: false, seen: 0, song: '', follow: 0, door: null as Door | null }); // open: the panel. seen: chat lines read. follow: whose place this window follows
/** Where everybody is; read by the drawings many times a second, so not in a store. */
export const places = new Map<number, At>(); export const onPlaces = new Set<() => void>(), onReact = new Set<(by: number, e: string, at: unknown) => void>(), onPlay = new Set<(t: Transport) => void>();
export const me = () => party.v.people.find(p => p.id === party.v.me), person = (id: number) => party.v.people.find(p => p.id === id), isHost = () => me()?.role === 'host', inside = () => party.v.state === 'live' || party.v.state === 'lost';

interface Seat { path: string; key: string; token: string; name: string; id: string; back: string } // back: the song that was open before
const SEAT = kept('fragor-seat'); let seat: Seat | null = null, ws: WebSocket | null = null, replica: Replica | null = null, item = '', tries = 0, timer = 0, sendT = 0, heard = 0, lostAt = 0;
const remember = () => { if (seat) sessionStorage.setItem(SEAT, JSON.stringify(seat)); else sessionStorage.removeItem(SEAT); };
const say = (m: object) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };

// ---- The clock of the server, for playing together ----
let ahead = 0, best = Infinity; export const serverNow = () => performance.timeOrigin + performance.now() + ahead;
const askTime = () => say({ time: performance.timeOrigin + performance.now() });
/** Several times in a row: the quickest answer tells the time best, and one alone may have waited behind something. */
export const askTimes = () => { for (let i = 0; i < 8; i++) window.setTimeout(askTime, i * 180); };
function clock([mine, theirs]: [number, number]) { const here = performance.timeOrigin + performance.now(), trip = here - mine; if (trip <= best) { best = trip; ahead = theirs + trip / 2 - here; } best += 0.2; }

// ---- Coming in, dropping out and coming back ----
/** Starts a session with the open song. */
export async function host(name: string, opts: Options) {
  party.set({ state: 'joining', why: '', door: null });
  try { const saved = await keepMine(); const r = await api.live(saved.id, name, opts); seat = { path: 'api/live/ws', key: r.key, token: r.token, name, id: r.id, back: saved.id }; replica = null; party.set({ token: r.token, id: r.id }); remember(); connect(); } catch (e) { party.set({ state: 'off' }); throw e; }
}
/** Joins with an invite. path: which way it goes; by default a session on this server. */
export async function join(token: string, name: string, path = 'api/live/ws') { if (inside()) return; party.set({ song: '', door: null }); await together.settle(); if (doc.v.save !== 'saved') throw new Error('Your own song is not saved yet. Try again in a moment.'); ui.set({ songBefore: ui.v.songId }); seat = { path, key: '', token, name, id: '', back: ui.v.songId }; replica = null; party.set({ state: 'joining', why: '', token }); connect(); }
/** After a reload of the page, back into the session it was in. */
export function resumeSeat() { try { seat = JSON.parse(sessionStorage.getItem(SEAT) ?? 'null'); } catch { seat = null; } if (!seat?.key) { seat = null; return false; } party.set({ state: 'joining', token: seat.token, id: seat.id }); connect(); return true; }
function connect() {
  clearTimeout(timer); const s = seat!, url = new URL(s.path, location.href); url.protocol = url.protocol.replace('http', 'ws'); const w = new WebSocket(url); w.binaryType = 'arraybuffer'; ws = w; heard = Date.now();
  w.onopen = () => { say({ hello: { v: 2, name: s.name, ...(s.key ? { key: s.key } : { token: s.token }) } }); }; w.onmessage = e => { if (ws !== w) return; heard = Date.now(); if (typeof e.data === 'string') { const m = JSON.parse(e.data); for (const k in m) ON[k]?.(m[k]); } else part(e.data); };
  w.onclose = () => { if (ws === w) dropped(); };
}
function dropped() {
  ws = null; for (const f of waiting.values()) f.no(new Error('The connection was lost.')); waiting.clear(); up = null; if (!seat || party.v.state === 'over' || party.v.state === 'off') return;
  if (party.v.state === 'joining' && !seat.key) { over('Nobody answers at this invite. Is the host still there?'); return; }
  if (party.v.state === 'live') { lostAt = Date.now(); party.set({ state: 'lost' }); places.clear(); moved(); } tries++; if (party.v.state === 'lost' && Date.now() - lostAt > 10 * 60000) { over('The connection could not be made again.'); return; } timer = window.setTimeout(connect, Math.min(5000, 250 * 2 ** Math.min(tries, 5)));
}
setInterval(() => { if (ws && ws.readyState <= 1 && inside() && Date.now() - heard > 14000) { const w = ws; ws = null; w.close(); dropped(); } }, 2000); // a line that went dead without saying so
setInterval(() => { if (party.v.state === 'live') askTime(); }, 8000); addEventListener('online', () => { if (party.v.state === 'lost') { tries = 0; connect(); } });

// Closing or leaving the page. Chrome may keep it alive in the background, so it says goodbye itself; the server then waits a short time only.
addEventListener('pagehide', () => { if (ws) { flush(); const w = ws; ws = null; w.close(4001); clearTimeout(timer); } }); addEventListener('pageshow', e => { if (e.persisted && seat && !ws) { party.set(v => ({ state: v.state === 'live' ? 'lost' : v.state })); lostAt = Date.now(); connect(); } });

/** Nothing is wrong when the server says goodbye: it says why. */
function over(why: string, rev = 0) {
  const was = party.v, w = ws, mine = isHost(); ws = null; w?.close(); clearTimeout(timer); clearTimeout(sendT); const left = replica?.pending.length ?? 0, home = seat?.back; seat = null; remember(); places.clear(); moved();
  if (was.state === 'joining' || mine || was.member) { // the song is in this library: go on as usual
    const back = doc.v.item, had = replica; release(); party.set({ state: 'off', why, people: [], play: null }); if (had && back) { doc.set({ item: { ...back, rev: rev || back.rev }, save: 'saved' }); if (left) adopt(doc.v.song, true); if (!mine) void api.library().catch(oops); } if (why) toast(why, was.state === 'joining'); if (!back && home) goHome(home); return;
  }
  party.set({ state: 'over', why, play: null }); for (const p of was.people) p.here = false;
}
function release() { replica = null; item = ''; together.may = null; together.local = null; together.goto = null; together.saves = false; together.items = []; together.copy = null; files.clear(); brought.clear(); }

// ---- What the server says ----
interface Welcome { you: number; key: string; n: number; song: Song; item: { id: string; rev: number }; items: Item[]; people: Person[]; opts: Options; chat: Line[]; play: Transport; time: number; member: boolean; reactions: string[] }
const ON: Record<string, (m: any) => void> = {
  welcome: (w: Welcome) => {
    const song = migrate(w.song), first = party.v.state === 'joining', same = !!replica && item === w.item.id; tries = 0; seat!.key = w.key; remember(); best = Infinity; ahead = w.time - (performance.timeOrigin + performance.now()); together.items = w.items.map(i => ({ ...i, away: !w.member || !lib.v.items.some(x => x.id === i.id) })); item = w.item.id;
    party.set({ state: 'live', me: w.you, people: w.people, opts: w.opts, chat: w.chat ?? [], member: w.member, reactions: w.reactions, play: w.play, hostAway: 0, song: song.name, ...(first ? { open: true, seen: w.chat?.length ?? 0 } : {}) }); together.may = may; together.local = local; together.goto = goTo; together.saves = true; together.copy = w.member ? null : keepCopy;
    if (same) { const r = replica!.resume(song, w.n); if (r.missed.length) history.foreign(r.missed); take(r.song); flush(); toast('Back in the session.'); } else { replica = new Replica(song, w.n); const mine = w.member ? itemOf(w.item.id) ?? null : null; if (first && isHost() && doc.v.item?.id === w.item.id && !diff(doc.v.song, song).length) take(song); else showShared(song, mine); }
    if (w.member && doc.v.item) doc.set(d => ({ item: { ...d.item!, rev: w.item.rev } })); doc.set({ save: 'saved', savedAt: Date.now() }); askTimes(); moved(); void hoard();
  },
  song: (m: { song: Song; item: { id: string; rev: number }; items: Item[]; n: number }) => { const song = migrate(m.song); replica = new Replica(song, Math.max(m.n, replica?.pending.at(-1)?.n ?? 0)); together.items = m.items.map(i => ({ ...i, away: !party.v.member || !lib.v.items.some(x => x.id === i.id) })); item = m.item.id; party.set({ song: song.name }); showShared(song, party.v.member ? { ...(itemOf(m.item.id) as Item), rev: m.item.rev } : null); if (!isHost()) toast(`The host opened "${song.name}".`); void hoard(); },
  do: (m: { by: number; n: number; steps: Step[] }) => { if (!replica) return; if (m.by === party.v.me) replica.mine(m.n, doc.v.song); else { history.foreign(m.steps); take(replica.foreign(m.steps)); } if (doc.v.save === 'saved') doc.set({ save: 'dirty' }); },
  no: (m: { n: number; why: string }) => { if (!replica) return; take(replica.refused(m.n)); toast(`Taken back: ${m.why}.`, true); },
  people: (people: Person[]) => { const was = party.v.people, gone = (p: Person) => !p.here || !people.some(x => x.id === p.id); for (const p of people) if (p.id !== party.v.me && p.here && !was.some(x => x.id === p.id)) toast(`${p.name} is here.`); for (const p of was) if (gone(p)) places.delete(p.id); party.set({ people, ...(people.some(p => p.role === 'host' && p.here) ? { hostAway: 0 } : {}) }); moved(); },
  door: (door: Door | null) => party.set({ door }), opts: (opts: Options) => party.set({ opts }), hostaway: (t: number) => party.set({ hostAway: t - ahead }), clock,
  at: (m: Record<string, At>) => { places.clear(); for (const k in m) if (+k !== party.v.me) places.set(+k, tidyAt(m[k])); moved(); },
  say: (l: Line) => party.set(v => ({ chat: [...v.chat, l].slice(-200), ...(v.open || l.by === v.me ? { seen: v.chat.length + 1 } : {}) })), react: (m: { by: number; e: string; at: unknown }) => { for (const f of onReact) f(m.by, m.e, m.at); }, play: (play: Transport) => { party.set({ play }); for (const f of onPlay) f(play); },
  item: (i: Item) => { together.items = [...together.items.filter(x => x.id !== i.id), { ...i, away: !lib.v.items.some(x => x.id === i.id) }]; if (isHost() && !lib.v.items.some(x => x.id === i.id)) putItem(i); doc.set({}); void hoard(); }, saved: (m: { rev: number; t: number }) => doc.set(d => ({ save: 'saved', savedAt: Date.now(), ...(d.item ? { item: { ...d.item, rev: m.rev, name: d.song.name } } : {}) })), unsaved: () => { if (isHost()) toast('The song could not be saved just now. Fragor keeps trying.', true); },
  end: (m: { why: string; rev: number }) => over(m.why, m.rev), out: (why: string) => over(why), note: (t: string) => toast(t, true), got: (m: { r: number; item: string }) => { waiting.get(m.r)?.ok(m.item); waiting.delete(m.r); }, nofile: (m: { r: number; why: string }) => { waiting.get(m.r)?.no(new Error(m.why)); waiting.delete(m.r); },
};
const moved = () => { for (const f of onPlaces) f(); };

// ---- Our own changes ----
let told = 0; const tell = (why: string) => { if (Date.now() - told > 1500) { told = Date.now(); toast(why, true); } };
/** Asked before every edit. */
function may(old: Song, now: Song, trying: boolean): boolean {
  if (party.v.state === 'over') { tell('The session is over. Keep a copy to go on with this song.'); return false; } const p = me(); if (!p) return false;
  const steps = diff(old, now), why = refusal(p.role, p.name, p.may, old, steps); if (why) { tell(why); return false; }
  const own = party.v.member ? [] : [...new Set(soundsIn(steps))].filter(id => !together.items.some(i => i.id === id)); if (!own.length) return true;
  if (trying) { tell('This sound is only on your computer. Put it on a channel to share it with the session.'); return false; } void share(own, steps).catch(oops); return false; // done once the sound is there
}
/** A guest brings sounds of their own library: they are sent first, then the edit happens with their new ids. */
async function share(ids: string[], steps: Step[]) {
  let text = JSON.stringify(steps); for (const id of ids) { const i = lib.v.items.find(x => x.id === id); if (!i) throw new Error('This sound is not in the session.'); if (!brought.has(id)) { toast(`Sharing "${i.name}" with the session…`); await send(i); } text = text.replaceAll(id, brought.get(id)!); }
  adopt(apply(doc.v.song, JSON.parse(text)));
}
function local(old: Song, now: Song) { if (!replica) return; replica.local(old, now); if (!sendT) sendT = window.setTimeout(() => { sendT = 0; flush(); }, 40); }
function flush() { if (party.v.state !== 'live' || !replica) return; for (const b of replica.outgoing()) say({ do: { n: b.n, steps: b.steps } }); }
/** Opening another song: the host takes everybody along, a guest leaves. Returns whether to open it here as usual. */
async function goTo(to: { id?: string; song?: Song }): Promise<boolean> {
  const name = to.song?.name ?? itemOf(to.id)?.name ?? 'the song';
  if (party.v.state === 'over') { if (!(await confirmed(`Open "${name}"?`, 'The song of the session that ended is closed. Keep a copy first if you want one.', 'Open'))) return false; leaveOver(false); return true; }
  if (!isHost()) { if (!(await confirmed('Leave the session?', `"${name}" opens for you alone.`, 'Leave and open it'))) return false; leave(false); return true; }
  if (!(await confirmed(`Open "${name}" for everybody?`, 'Everyone in the session moves to it with you. The song you are in now is saved.', 'Open for all'))) return false; let id = to.id; if (to.song) { const c = await api.create({ kind: 'song', name: to.song.name, project: to.song.project, doc: to.song }); putItem(c); id = c.id; } if (id) say({ song: id }); return false;
}
/** Leaves for good. home: back to the song that was open before. */
export function leave(home = true) { say({ leave: true }); const back = seat?.back, w = ws; ws = null; seat = null; remember(); clearTimeout(timer); window.setTimeout(() => w?.close(), 200); release(); party.set({ state: 'off', people: [], play: null, open: false }); places.clear(); moved(); if (home) goHome(back); }
export function leaveOver(home = true) { release(); party.set({ state: 'off', people: [], open: false }); if (home) goHome(ui.v.songBefore); }
const goHome = (id = '') => { showShared(null, null); if (id && lib.v.items.some(i => i.id === id && !i.deleted)) void openSong(id).catch(oops); };
export const end = () => say({ end: true }), chat = (text: string) => say({ say: text }), react = (e: string, at: unknown = null) => say({ react: { e, at } }), setOpts = (o: Partial<Options>) => say({ opts: { ...party.v.opts, ...o } }), setWho = (id: number, w: { role: Role; may: May; same?: boolean }) => say({ who: { id, ...w } }), kick = (id: number) => say({ kick: id }), listen = (on: boolean) => say({ listen: on }), playAll = (t: { playing: boolean; pos: number; mode: PlayMode }) => say({ play: t });
let lastAt = ''; export const moveTo = (a: At) => { const t = JSON.stringify(a); if (t !== lastAt || party.v.state !== 'live') { lastAt = t; say({ at: a }); } };

// ---- Sound files over the same connection ----
const waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void; parts: Uint8Array[] }>(), files = new Map<string, { f: FileRef; b: Promise<ArrayBuffer> }>(), brought = new Map<string, string>(); let req = 0, up: Promise<unknown> | null = null;
function part(b: ArrayBuffer) { const d = new DataView(b), r = d.getUint32(1), w = waiting.get(r); if (!w || d.getUint8(0) !== 1) return; w.parts.push(new Uint8Array(b, 6)); if (d.getUint8(5)) { waiting.delete(r); w.ok(new Blob(w.parts as BlobPart[]).arrayBuffer()); } }
const awaits = <T,>(send: (r: number) => void) => new Promise<T>((ok, no) => { const r = ++req; waiting.set(r, { ok, no, parts: [] }); send(r); });
/** Fetches a sound of the session, and keeps it for a copy of the song. */
together.file = async (i, f) => { const k = files.get(i.id); let b = k?.f.sum === f.sum ? k.b : null; if (!b) { b = awaits<ArrayBuffer>(r => say({ get: { r, item: i.id, file: f.name } })); files.set(i.id, { f, b }); b.catch(() => files.delete(i.id)); } return (await b).slice(0); };
/** Fetches everything the song uses, so a copy is whole even after the host has gone. */
async function hoard() { if (party.v.member || !party.v.opts.copy) return; for (const i of together.items) { const f = mainFile(i); if (f) await together.file!(i, f).catch(() => {}); } }
async function send(i: Item) {
  const f = mainFile(i); if (!f) throw new Error(`"${i.name}" has no sound file.`); while (up) await up.catch(() => {}); if (brought.has(i.id)) return; const b = new Uint8Array(await fetchFile(i, f)); if (b.length > 40 << 20) throw new Error(`"${i.name}" is larger than 40 MB, too large to share.`);
  const done = awaits<string>(r => { say({ put: { r, kind: i.kind, name: i.name, file: f.name, size: b.length, data: i.data ?? {} } }); void (async () => { for (let o = 0; o < b.length && waiting.has(r); o += 65536) { const p = b.subarray(o, o + 65536), m = new Uint8Array(p.length + 6); m[0] = 2; new DataView(m.buffer).setUint32(1, r); m.set(p, 6); while (ws && ws.bufferedAmount > 1 << 20) await new Promise(ok => setTimeout(ok, 20)); ws?.send(m); } })(); }); up = done; try { brought.set(i.id, await done); } finally { up = null; }
}

// ---- Keeping a copy ----
export async function keepCopy() {
  const s = doc.v.song, ids = new Map<string, string>(), used = new Set([...s.channels.map(c => c.inst.sample), ...(s.pads ?? [])]); if (!party.v.opts.copy && !isHost()) { toast('The host has not allowed copies.', true); return; } if (visiting()) { await saveSongFile(); return; }
  if (!party.v.member) for (const i of together.items) { if (!used.has(i.id)) continue; const own = [...brought].find(([, to]) => to === i.id); if (own) { ids.set(i.id, own[0]); continue; } const f = mainFile(i); if (!f) continue; const b = await together.file!(i, f), c = await api.create({ kind: i.kind, name: i.name, project: s.project, tags: ['from a session'], data: i.data }); putItem(await api.upload(c.id, f.name, new Uint8Array(b))); ids.set(i.id, c.id); }
  const copy = withSounds(s, ids); copy.name = `${s.name} (copy)`; const c = await api.create({ kind: 'song', name: copy.name, project: copy.project, doc: copy }); putItem(c); toast(`"${c.name}" is in your library.`); return c;
}
/** After the end: the copy opens, and it is yours alone. */
export async function keepAndOpen() { const c = await keepCopy(); if (c) { leaveOver(false); await openSong(c.id); } }
