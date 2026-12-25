// Playing by hand: the letter keys and MIDI keyboards, heard live and recorded into the open pattern.
import { ROOT } from '../../engine/song.ts';
import type { Note } from '../../engine/types.ts';
import { isDrum } from './actions.ts';
import { lag, noteOff, noteOn, play, posNow, shared, stop } from './audio.ts';
import { pressMake, releaseMake } from './bench.ts';
import { doc, edit, go, Store, toast, ui } from './store.ts';

interface Held { id: Promise<number>; ch: string; pat: string; k: number; v: number; from: number | null }
const held = new Map<string, Held>(); let take = 0, keysWere = false, was = false;
/** The names of the MIDI keyboards that are connected. */
export const midi = new Store({ names: [] as string[], error: '' });

/** A key goes down: heard at once, and noted if recording. by: what is held, to let go of the same. */
export function press(by: string, key: number, vel = 0.8) {
  if (held.has(by)) return; const { ch, pat, recording } = ui.v, c = doc.v.song.channels.find(x => x.id === ch); if (!c) return; const k = isDrum(c.inst) ? ROOT : key, at = posNow() - lag();
  held.set(by, { id: noteOn(ch, k, vel), ch, pat, k, v: Math.max(0.1, Math.min(1, vel)), from: recording && at > -0.75 ? at : null });
}
export function release(by: string) { const h = held.get(by); if (!h) return; held.delete(by); void h.id.then(noteOff); if (h.from !== null) note(h, posNow() - lag()); }
export const letGo = () => { for (const k of [...held.keys()]) release(k); };
/** Writes a played note into its pattern, moved to the grid if the user wants it tidy. */
function note(h: Held, end: number) {
  const s = doc.v.song, p = s.patterns.find(x => x.id === h.pat), c = s.channels.find(x => x.id === h.ch); if (!p || !c) return; const g = ui.v.tidy, fit = (x: number) => (g ? Math.round(x / g) * g : +x.toFixed(3)), t = ((fit(Math.max(0, h.from!)) % p.len) + p.len) % p.len; let d = end - h.from!; if (d < 0) d += p.len; d = isDrum(c.inst) ? 1 : Math.min(p.len - t, Math.max(g || 0.25, fit(d)));
  const n: Note = { t, d, k: h.k, v: +h.v.toFixed(2) }; edit(q => { const x = q.patterns.find(y => y.id === p.id)!; x.notes[c.id] = [...(x.notes[c.id] ?? []).filter(o => !(o.k === n.k && Math.abs(o.t - n.t) < 0.05)), n]; }, 'rec:' + take);
}
/** Starts or ends a take. The pattern goes round, and each round adds to it. */
export function record() {
  if (ui.v.recording) { stop(); return; } if (shared.on()) { toast('Recording is for you alone. Untick Listen together first.', true); return; } if (ui.v.room !== 'patterns') go('patterns'); take++; const lead = ui.v.countIn ? 16 : 0; keysWere = ui.v.keys; ui.set({ mode: 'pattern', keys: true }); void play(lead).then(() => ui.set({ recording: true })).catch(() => {});
}
ui.sub(() => { const on = ui.v.recording; if (on === was) return; was = on; if (!on) { for (const [k, h] of held) { release(k); h.from = null; } ui.set({ keys: keysWere }); } });

let access: MIDIAccess | null = null; const down = new Set<string>(); let pedal = false;
function hook() { if (!access) return; const l = [...access.inputs.values()].filter(i => i.state !== 'disconnected'); for (const i of l) i.onmidimessage = heard; midi.set({ names: l.map(i => i.name ?? 'MIDI keyboard'), error: '' }); }
function heard(e: MIDIMessageEvent) {
  const [s = 0, a = 0, b = 0] = e.data ?? [], kind = s & 0xf0, by = 'm' + a; if (ui.v.room === 'instruments') { if (kind === 0x90 && b) pressMake(by, a, 0.2 + b / 127 * 0.8); else if (kind === 0x80 || kind === 0x90) releaseMake(by); return; } if (ui.v.room !== 'patterns' && ui.v.room !== 'playlist') return;
  if (kind === 0x90 && b) { release(by); down.add(by); press(by, a, 0.2 + b / 127 * 0.8); } else if (kind === 0x80 || kind === 0x90) { down.delete(by); if (!pedal) release(by); } else if (kind === 0xb0 && a === 64) { pedal = b > 63; if (!pedal) for (const k of [...held.keys()]) if (k[0] === 'm' && !down.has(k)) release(k); }
}
/** Asks Chrome for the MIDI keyboards. Chrome asks the user the first time. */
export async function connectMidi() {
  if (!navigator.requestMIDIAccess) { midi.set({ error: 'This browser cannot use MIDI keyboards.' }); return; }
  try { access = await navigator.requestMIDIAccess(); access.onstatechange = hook; hook(); ui.set({ midi: true }); } catch { midi.set({ error: 'Chrome did not allow it. Click the icon left of the address and allow MIDI devices.' }); ui.set({ midi: false }); }
}
/** Connects on opening when it was allowed before, so a keyboard just works. */
export async function reconnect() { if (!ui.v.midi) return; try { const p = await navigator.permissions.query({ name: 'midi' as PermissionName }); if (p.state === 'granted') await connectMidi(); } catch (e) { console.warn(e); } }

let taps: number[] = [];
/** Sets the tempo from the time between taps. */
export function tapTempo() {
  const t = performance.now(); if (t - (taps.at(-1) ?? 0) > 2000) taps = []; taps = [...taps, t].slice(-9); if (taps.length < 3) { toast('Keep tapping in time…'); return; } const gaps = taps.slice(1).map((x, i) => x - taps[i]!).sort((a, b) => a - b), mid = gaps.slice(Math.floor(gaps.length / 4), Math.ceil(gaps.length * 3 / 4)), bpm = Math.round(60000 / (mid.reduce((a, b) => a + b, 0) / mid.length));
  if (bpm < 20 || bpm > 300) return; edit(s => { s.bpm = bpm; }, 'bpm'); toast(`${bpm} beats a minute`);
}
