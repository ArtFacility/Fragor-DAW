import workletUrl from './worklet.ts?worker&url';
import type { Fx, Instrument, Multi, PlayMode, Sample, Song } from '../../engine/types.ts';
import { unpackMulti } from '../../engine/sf2.ts';
import { fileUrl, type Item } from './api.ts';
import { doc, itemOf, lib, oops, playMode as songMode, roomMode, Store, toast, together, ui } from './store.ts';

type Lists = Record<string, { ids: string[]; changed: { id: string }[] }>;
export type ToEngine = { t: 'song'; song: Song } | { t: 'patch'; set: Partial<Song>; lists: Lists } | { t: 'sample'; id: string; s: Sample } | { t: 'multi'; id: string; m: Multi }
  | { t: 'play'; gen: number; mode: PlayMode; at: number; lead?: number; when?: number } | { t: 'mode'; gen: number; mode: PlayMode; at: number; keep?: boolean } | { t: 'next'; mode: PlayMode; at: number } | { t: 'metro'; on: boolean } | { t: 'stop'; gen: number } | { t: 'on'; ch: string; key: number; vel: number; id: number; inst?: Instrument; fx?: Fx[] } | { t: 'off'; id: number } | { t: 'fades'; f: Record<string, number> } | { t: 'hear'; s: Sample | null; g: number } | { t: 'shot'; id: string; g: number };

export const SR = 44100;
export const live = { pos: 0, meters: {} as Record<string, number>, voices: 0, at: 0, load: 0, loud: -100, over: 0 }; // read every frame by the drawings, so not in a store
export const onTick = new Set<() => void>(); export const onSwitch = new Set<(id: string) => void>();
export const samples = new Map<string, Sample>(), multis = new Map<string, Multi>();
let ctx: AudioContext | null = null, node: AudioWorkletNode | null = null, sent: Song | null = null, starting: Promise<void> | null = null;
const post = (m: ToEngine) => node?.port.postMessage(m);

/** Starts audio. Chrome only allows it after a click or key press, so it is called from those. */
export function start(): Promise<void> {
  if (ctx?.state === 'suspended') void ctx.resume();
  return (starting ??= (async () => {
    ctx = new AudioContext({ sampleRate: SR, latencyHint: 'interactive' }); await ctx.audioWorklet.addModule(workletUrl);
    node = new AudioWorkletNode(ctx, 'fragor', { numberOfInputs: 0, outputChannelCount: [2] }); node.connect(ctx.destination);
    node.onprocessorerror = () => { oops(new Error('The sound engine stopped. Reload the page; your song is saved.')); };
    node.port.onmessage = ({ data: m }) => { if (m.t === 'load') { live.load = m.v; if (m.v > 0.85 && ui.v.playing) toast('This song is close to what this computer can play live. Exports are not affected.', true); return; }
      if (m.t === 'switched') { if (m.gen === gen) took(m.pos); return; } if (m.gen === gen && ui.v.playing) { live.pos = m.pos; live.at = performance.now(); spot = { pos: m.pos, time: m.time }; if (!m.playing) stopNow(); } live.voices = m.voices; live.loud = m.loud; live.over = m.over; for (const k in live.meters) live.meters[k]! *= 0.8; for (const k in m.meters) live.meters[k] = Math.max(live.meters[k] ?? 0, m.meters[k]); for (const f of onTick) f(); };
    for (const [id, s] of samples) post({ t: 'sample', id, s }); for (const [id, m] of multis) post({ t: 'multi', id, m }); if (ui.v.metro) post({ t: 'metro', on: true }); sync();
  })().catch(e => { starting = null; oops(e); throw e; }));
}
const LISTS = ['channels', 'patterns', 'tracks', 'autos', 'sections'] as const;
/** Tells the audio thread what changed since last time; a long song is not sent again for one knob. */
function sync() {
  const s = doc.v.song; if (!node || s === sent) return; if (!sent) { sent = s; post({ t: 'song', song: s }); return; }
  const set: Record<string, unknown> = {}, lists: Lists = {};
  for (const k of Object.keys(s) as (keyof Song)[]) { if (s[k] === sent[k]) continue; if ((LISTS as readonly string[]).includes(k)) { const old = new Set(sent[k] as { id: string }[]); lists[k] = { ids: (s[k] as { id: string }[]).map(x => x.id), changed: (s[k] as { id: string }[]).filter(x => !old.has(x)) }; } else set[k] = s[k]; }
  sent = s; post({ t: 'patch', set: set as Partial<Song>, lists });
}
/** Where playing starts from, kept apart for the pattern and for the song. */
export const cue = { pattern: 0, song: 0 };
/** What plays now. The ghosts one wants to hear sound along, but only for oneself. */
export const playMode = (): PlayMode => { const m = songMode(), u = ui.v; if (m.kind !== 'pattern' || !u.hearGhosts || u.simple || shared.on()) return m; const l = doc.v.song.patterns.filter(p => p.id !== m.id && u.ghostPats.includes(p.id)).map(p => p.id); return l.length ? { ...m, with: l } : m; };
const kind = () => (ui.v.mode === 'pattern' ? 'pattern' as const : 'song' as const);
const redraw = () => { for (const f of onTick) f(); };
const patLen = () => doc.v.song.patterns.find(p => p.id === ui.v.pat)?.len ?? 16;
/** Where playing would start: the mark, or the beginning when the mark is outside what plays. */
const rest = () => { const [a, b] = reach(), c = cue[kind()]; return c >= a && c < b ? c : a; };
/** The steps the playhead can be put on now. */
export const reach = (): [number, number] => { const m = playMode(); return m.kind === 'pattern' ? [0, patLen()] : ui.v.mode === 'section' ? [m.from, m.to] : [0, Math.max(m.to, 16)]; };
let gen = 0; // counts plays, seeks and stops, so a late report about an earlier one can't move the playhead
let lastMode = ''; export let heard: PlayMode = { kind: 'pattern', id: '' }; let pending: { mode: PlayMode; id: string } | null = null; // heard: what sounds now; pending: what takes over on the next bar
const modeKey = () => JSON.stringify(playMode());
doc.sub(() => { sync(); loadSounds(); modeChanged(); }); ui.sub(modeChanged); lib.sub(loadSounds);
/** Keeps the music running when another pattern, section or room is picked: at once where it fits, otherwise on the next bar. */
function modeChanged() {
  const k = modeKey(); if (k === lastMode) return; lastMode = k; const m = playMode(); if (ui.v.playing && shared.on()) return; // what everybody hears does not follow one person around
  if (!ui.v.playing) { heard = m; live.pos = rest(); redraw(); return; }
  const pat = m.kind === 'pattern' && heard.kind === 'pattern', same = k === JSON.stringify(heard), inside = m.kind === 'range' && heard.kind === 'range' && live.pos >= m.from && live.pos < m.to;
  const was = heard; if (pat || same || inside) { pending = null; heard = m; post({ t: 'mode', gen: ++gen, mode: m, at: pat ? live.pos % patLen() : live.pos, keep: inside || same || (m.kind === 'pattern' && was.kind === 'pattern' && m.id === was.id) }); return; }
  const c = cue[kind()], at = m.kind === 'range' ? (c >= m.from && c < m.to ? c : m.from) : 0; pending = { mode: m, id: '' }; post({ t: 'next', mode: m, at });
}
function took(pos: number) { if (!pending) return; const { mode, id } = pending; pending = null; heard = mode; live.pos = pos; live.at = performance.now(); if (id) { lastMode = JSON.stringify(mode); ui.set({ section: id, looping: true, mode: 'section' }); for (const f of onSwitch) f(id); } redraw(); }

export const playing = () => ui.v.playing;
/** Plays a pattern after a count-in while a microphone listens. each gets the sound with the second of the music at which the singer heard what was playing. */
export async function listenIn(mic: MediaStream, o: { mode: PlayMode; lead: number; step: number; click: boolean }, each: (x: Float32Array, at: number, sr: number) => void) {
  await start(); const c = ctx!, src = c.createMediaStreamSource(mic), n = new AudioWorkletNode(c, 'fragor-ear', { numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' }); src.connect(n); n.connect(c.destination); const metro = ui.v.metro, when = c.currentTime + 0.25, late = (c.outputLatency || 0) + (c.baseLatency || 0) + ((mic.getAudioTracks()[0]?.getSettings() as { latency?: number }).latency ?? 0.01), zero = when + o.lead * o.step + late;
  n.port.onmessage = ({ data }: MessageEvent<{ s: Float32Array; at: number }>) => each(data.s, data.at - zero, c.sampleRate); post({ t: 'metro', on: o.click }); lastMode = modeKey(); pending = null; heard = o.mode; post({ t: 'play', gen: ++gen, mode: o.mode, at: 0, lead: o.lead, when }); live.pos = -o.lead; live.at = performance.now() + 250; ui.set({ playing: true });
  return { close() { n.port.onmessage = null; src.disconnect(); n.disconnect(); post({ t: 'metro', on: metro }); } };
}
/** While listening together, playing, stopping and jumping are asked of everybody (listen.ts). */
export const shared = { on: () => false, ask: (_playing: boolean, _pos: number, _mode: PlayMode) => {} };
/** Starts at a moment of performance.now(), or as soon after it as this computer can. at tells the place for a moment. */
export async function playAt(mode: PlayMode, at: (t: number) => number, t: number) {
  await start(); const c = ctx!; let ts = c.getOutputTimestamp(); for (let i = 0; i < 60 && !(ts.performanceTime && ts.contextTime! > 0.05); i++) { await new Promise(r => setTimeout(r, 25)); ts = c.getOutputTimestamp(); } // a sound card that has just been opened doesn't know the time yet
  t = Math.max(t, performance.now() + 80); const when = ts.performanceTime ? ts.contextTime! + (t - ts.performanceTime) / 1000 : c.currentTime + (t - performance.now()) / 1000, pos = at(t); pending = null; heard = mode; lastMode = modeKey(); post({ t: 'play', gen: ++gen, mode, at: pos, when }); live.pos = pos; live.at = t; spot.time = 0; ui.set({ playing: true });
}
/** A place in the music and the moment of performance.now() at which it is heard, both told by the audio thread. */
export function where() { const ts = ctx?.getOutputTimestamp(); return ts?.performanceTime && spot.time && ui.v.playing ? { pos: spot.pos, t: ts.performanceTime + (spot.time - ts.contextTime!) * 1000 } : null; }
let spot = { pos: 0, time: 0 };
export async function play(lead = 0) {
  if (shared.on()) { shared.ask(true, rest(), playMode()); void start(); return; }
  await start(); const at = lead ? 0 : rest(); lastMode = modeKey(); heard = playMode(); pending = null; post({ t: 'play', gen: ++gen, mode: heard, at, lead }); live.pos = at - lead; live.at = performance.now(); ui.set({ playing: true });
}
/** Stops, and goes back to where playing began. */
export function stop() { if (shared.on() && ui.v.playing) { shared.ask(false, 0, playMode()); return; } stopNow(); }
export function stopNow() { if (ui.v.recording) ui.set({ recording: false }); pending = null; post({ t: 'stop', gen: ++gen }); ui.set({ playing: false, mode: roomMode() }); live.pos = rest(); redraw(); }
export const toggle = () => { if (ui.v.playing) stop(); else { ui.set({ mode: roomMode() }); void play().catch(() => {}); } };
/** Plays the whole song from any room; stops it when it already is playing. */
export const toggleSong = () => { if (ui.v.playing && ui.v.mode === 'song') { stop(); return; } ui.set({ mode: 'song' }); if (!ui.v.playing) void play().catch(() => {}); };
export const setMetro = (on: boolean) => { ui.set({ metro: on }); post({ t: 'metro', on }); };
/** Moves the playhead. While the music plays, a drag only moves the mark; the music jumps when it ends. */
export function seek(at: number, dragging = false) {
  cue[kind()] = at = Math.max(0, at); if (!ui.v.playing) live.pos = at; else if (!dragging && !pending) { const [a, b] = reach(); if (at >= a && at < b) { if (shared.on()) { shared.ask(true, at, playMode()); return; } live.pos = at; live.at = performance.now(); post({ t: 'mode', gen: ++gen, mode: playMode(), at }); } } redraw();
}
export const toStart = () => seek(reach()[0]);
/** One beat or bar left or right. */
export function step(dir: 1 | -1, by: number) { const [a, b] = reach(), at = ui.v.playing ? live.pos : cue[kind()], n = dir > 0 ? Math.floor(at / by + 1e-6) + 1 : Math.ceil(at / by - 1e-6) - 1; seek(Math.min(Math.max(a, b - by), Math.max(a, n * by))); }
/** Dragging in a ruler. at() turns the mouse's place into steps. */
export function scrub(e: React.PointerEvent, at: (e: { clientX: number }) => number) {
  if (e.button) return; const el = e.currentTarget as HTMLElement; el.setPointerCapture(e.pointerId); seek(at(e), true); const mv = (m: PointerEvent) => seek(at(m), true);
  const up = (m: PointerEvent) => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); seek(at(m)); }; el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
}
/** Game preview: switch to a section when the next bar starts. */
export const switchNext = (id: string) => { if (shared.on()) { toast('Not while you listen together.'); return; } const s = doc.v.song.sections.find(x => x.id === id); if (s) { pending = { mode: { kind: 'range', from: s.t, to: s.t + s.l }, id }; post({ t: 'next', mode: pending.mode, at: s.t }); } };

export const setFades = (f: Record<string, number>) => post({ t: 'fades', f });
let noteId = 1;
export async function noteOn(ch: string, key: number, vel = 0.8, inst?: Instrument, fx?: Fx[]): Promise<number> { const id = ++noteId; await start(); if (inst?.sample) await loadSound(inst.sample).catch(oops); post({ t: 'on', ch, key, vel, id, ...(inst ? { inst } : {}), ...(fx ? { fx } : {}) }); return id; }
export const noteOff = (id: number) => post({ t: 'off', id });
export async function tap(ch: string, key: number, vel = 0.8, inst?: Instrument, ms = 260, fx?: Fx[]) { const id = await noteOn(ch, key, vel, inst, fx); setTimeout(() => noteOff(id), ms); }
export async function hear(s: Sample | null, g = 0.8) { if (!s && !node) return; await start(); post({ t: 'hear', s, g }); }
/** Plays an effect from the library over the music, as a game would. */
export async function shot(id: string, g = 0.8) { await start(); await loadSound(id); post({ t: 'shot', id, g }); }

/** Gives the engine an instrument that is not in the library. Its id starts with ~. */
export const lend = (id: string, m: Multi) => { multis.set(id, m); post({ t: 'multi', id, m }); };
const dec = new OfflineAudioContext(2, 1, SR);
export async function decode(b: ArrayBuffer): Promise<Sample> { const a = await dec.decodeAudioData(b).catch(() => { throw new Error('Chrome cannot read this sound file.'); }); return { sr: a.sampleRate, l: a.getChannelData(0).slice(), ...(a.numberOfChannels > 1 ? { r: a.getChannelData(1).slice() } : {}) }; }
export const mainFile = (i: Item) => i.files.find(f => f.name.endsWith('.ogg')) ?? i.files.find(f => /\.(wav|mp3|frgi)$/.test(f.name));
export async function fetchFile(i: Item, f = mainFile(i)): Promise<ArrayBuffer> { if (!f) throw new Error(`"${i.name}" has no sound file.`); if (i.away && together.file) return together.file(i, f); const r = await fetch(fileUrl(i, f)); if (!r.ok || r.headers.get('Content-Type')?.includes('html')) throw new Error(`"${i.name}" could not be loaded.`); return r.arrayBuffer(); }
const wait = new Map<string, Promise<void>>(), sums = new Map<string, string>();
/** Loads a library sound for the engine, and again when it was changed since. */
export function loadSound(id: string): Promise<void> {
  if (id[0] === '~') return multis.has(id) ? Promise.resolve() : Promise.reject(new Error('This sound is still being worked out. Try again in a moment.'));
  const i = itemOf(id), f = i && mainFile(i); if (!i || !f) return Promise.reject(new Error('A sound this song uses is no longer in the library.'));
  if (sums.get(id) === f.sum) return wait.get(id)!; sums.set(id, f.sum);
  const p = (async () => { const b = await fetchFile(i, f); if (i.kind === 'inst') { const m = unpackMulti(b); multis.set(id, m); post({ t: 'multi', id, m }); } else { const s = await decode(b); samples.set(id, s); post({ t: 'sample', id, s }); } })();
  p.catch(() => sums.delete(id)); wait.set(id, p); return p;
}
/** Library sounds that could not be loaded, and why. */
export const broken = new Store<{ why: Record<string, string> }>({ why: {} }); let told = '', tellT = 0; const tried = new Map<string, { sum?: string; at: number }>();
function loadSounds() {
  if (!lib.v.ready) return; for (const id of new Set(doc.v.song.channels.map(c => c.inst.sample))) if (id && !resting(id)) loadSound(id).then(() => { if (broken.v.why[id]) broken.set(b => { const { [id]: _, ...why } = b.why; return { why }; }); }, e => { tried.set(id, { sum: sumOf(id), at: Date.now() }); if (broken.v.why[id] !== e.message) broken.set(b => ({ why: { ...b.why, [id]: e.message } })); clearTimeout(tellT); tellT = window.setTimeout(tell, 300); });
}
const sumOf = (id: string) => { const i = itemOf(id); return i && mainFile(i)?.sum; };
/** This runs at every edit, so a sound that failed is left alone for a while, unless its file changed. */
const resting = (id: string) => { const t = tried.get(id); return !!t && !!broken.v.why[id] && t.sum === sumOf(id) && Date.now() - t.at < 20000; };
/** One message for all of them, and only once. */
function tell() { const l = doc.v.song.channels.filter(c => broken.v.why[c.inst.sample ?? '']), names = l.map(c => c.name).join(', '); if (!l.length || names === told) return; told = names; toast(l.length === 1 ? `${names} is silent: ${broken.v.why[l[0]!.inst.sample!]}` : `${names} are silent: their sounds are missing or damaged. The rest plays.`, true); }
/** How far behind the song position the speakers are, in steps. */
export const lag = () => ((ctx?.outputLatency ?? 0) + (ctx?.baseLatency ?? 0)) * doc.v.song.bpm / 15;
/** The song position now, smoothed between the audio thread's reports. */
export const posNow = () => (ui.v.playing ? live.pos + Math.max(0, Math.min(120, performance.now() - live.at)) / 1000 * doc.v.song.bpm / 15 : live.pos);
