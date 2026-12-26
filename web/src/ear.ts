// The microphone, only to turn singing into notes. What it hears goes straight into the pitch follower: no sound is kept, saved or sent, and the microphone is let go when a take ends.
import type { Note } from '../../engine/types.ts';
import { fit, Follower, notesOf, tuning, type Moment, type Sung } from '../../engine/sing.ts';
import { listenIn, playing, shared, stopNow } from './audio.ts';
import { SCALES } from './presets.ts';
import { dropTrial, keepTrial, Store, trial, trialBase, ui } from './store.ts';

export const ear = new Store({
  state: 'idle' as 'idle' | 'asking' | 'count' | 'on' | 'done', error: '', ch: '', pat: '', at: 0, loud: 0, now: 0, // at: steps sung so far. now: the key heard this moment, 0 for none
  bars: 0, along: true, click: true, inScale: true, snap: 1, shortest: 0.5, octave: 0, shift: 0, add: false, sung: null as Sung[] | null, // bars: 0 for as long as the pattern
});
/** The line as it was sung, for the piano roll. t0: seconds from the start of the music to the first moment. */
export const line = { l: [] as Moment[], t0: 0, off: 0, step: 0.125 };
let end: (() => void) | null = null, turn = 0;
const WHY: Record<string, string> = { NotAllowedError: 'The microphone was not allowed. Click the icon left of the address, or the one with the camera or microphone at its right, allow it, and try again. In the app, look in the settings of Windows under Privacy, Microphone.', NotFoundError: 'No microphone was found. Plug one in, or turn it on in the sound settings of this computer.', NotReadableError: 'The microphone is there, but another program is holding it or it is turned off.' };
WHY.SecurityError = WHY.NotAllowedError!; WHY.OverconstrainedError = WHY.DevicesNotFoundError = WHY.NotFoundError!;

/** How long a take is: an empty pattern that is used nowhere grows, since a tune needs room. */
export function lengthOf() { const s = trialBase(), p = s.patterns.find(x => x.id === ui.v.pat); if (!p) return 16; if (ear.v.bars) return ear.v.bars * 16; return p.len === 16 && !Object.values(p.notes).some(l => l.length) && !s.tracks.some(t => t.clips.some(c => c.p === p.id)) ? 64 : p.len; }
/** Makes the pattern long enough, with what the others play going on in it, and puts the sung notes in. */
function write(notes: Note[] | null, len: number) {
  const { ch, pat, add } = ear.v; trial({ ch, name: 'what you sang', key: 'sing' }, d => { const q = d.patterns.find(x => x.id === pat); if (!q) return; const was = q.len; if (len > was) { for (const id of Object.keys(q.notes)) if (id !== ch || add) { const l = q.notes[id]!; q.notes[id] = Array.from({ length: Math.ceil(len / was) }, (_, i) => l.filter(n => n.t < was && n.t + i * was < len).map(({ id: nid, ...n }) => ({ ...n, ...(i ? {} : { id: nid }), t: n.t + i * was, d: Math.min(n.d, len - n.t - i * was) }))).flat() as Note[]; } q.len = len; }
    if (notes) q.notes[ch] = [...(add ? q.notes[ch] ?? [] : (q.notes[ch] ?? []).filter(n => n.t >= len)), ...notes]; });
}
let took = 16;
/** Fits the last take again with the settings as they are, always from what was sung. */
export function refit() { const v = ear.v, s = trialBase(); if (v.state !== 'done' || !v.sung?.length) return; if (ui.v.trying && ui.v.trying.key !== 'sing') keepTrial(); write(fit(v.sung, { step: line.step, key: s.key, scale: v.inScale ? SCALES[s.scale] ?? null : null, snap: v.snap, shortest: v.shortest, octave: v.octave, shift: v.shift, len: took }), took); }
export const change = (x: Partial<typeof ear.v>) => { ear.set(x); refit(); };

export async function sing() {
  if (ear.v.state === 'asking') return; if (ear.v.state === 'count' || ear.v.state === 'on') { end?.(); return; } if (ui.v.trying) { if (ui.v.trying.key === 'sing') dropTrial(); else keepTrial(); }
  if (shared.on()) { ear.set({ error: 'Singing is for you alone. Untick Listen together first.' }); return; }
  if (!navigator.mediaDevices?.getUserMedia) { ear.set({ error: isSecureContext ? 'This browser cannot use a microphone.' : 'Browsers only give the microphone to pages with https, or to this computer itself. Use the Fragor app, or open this page over https.' }); return; }
  const mine = ++turn, { ch, pat } = ui.v; line.l = []; ear.set({ state: 'asking', error: '', sung: null, ch, pat, at: 0, loud: 0, now: 0 }); let mic: MediaStream;
  try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } }); } catch (e) { if (mine === turn) ear.set({ state: 'idle', error: WHY[(e as Error).name] ?? 'The microphone could not be opened: ' + (e as Error).message }); return; }
  const free = () => { for (const t of mic.getTracks()) t.stop(); }; if (mine !== turn || ui.v.pat !== pat || ui.v.ch !== ch) { free(); if (mine === turn) ear.set({ state: 'idle' }); return; }
  took = lengthOf(); if (took > (trialBase().patterns.find(x => x.id === pat)?.len ?? 16)) write(null, took); const step = 15 / trialBase().bpm; line.step = step; let f: Follower | null = null, over = false, close = () => {}, un = () => {};
  const finish = (keep: boolean) => {
    if (over) return; over = true; end = null; un(); close(); free(); if (playing()) stopNow(); if (mine !== turn) return; if (!keep) { if (ui.v.trying?.key === 'sing') dropTrial(); ear.set({ state: 'idle' }); return; }
    line.off = tuning(line.l); const sung = notesOf(line.l).map(n => ({ ...n, t: n.t + line.t0 })).filter(n => n.t + n.d > 0.03); if (!sung.length) { if (ui.v.trying?.key === 'sing') dropTrial(); const top = Math.max(0, ...line.l.map(m => m.e)); line.l = []; ear.set({ state: 'idle', error: top < 0.002 ? 'The microphone gave only silence. Is it muted, or is another one chosen in the sound settings?' : 'No tune was heard. Sing or hum a little louder and closer, one note after the other.' }); return; }
    ear.set({ state: 'done', sung, octave: 0 }); refit();
  };
  try {
    const got = await listenIn(mic, { mode: { kind: 'pattern', id: pat, ...(ear.v.along ? {} : { quiet: true }) }, lead: 16, step, click: ear.v.click }, (x, at, sr) => { // at: seconds in the music when the singer heard it
      if (over) return; if (!f) { f = new Follower(sr); line.l = f.line; line.t0 = at; } f.add(x); const m = f.line.at(-1), pos = (at + x.length / sr) / step; ear.set({ state: pos < 0 ? 'count' : 'on', at: pos, loud: m?.e ?? 0, now: m?.k ?? 0 }); if (pos >= took + 0.25 / step / 4) finish(true);
    }); close = got.close; if (over || mine !== turn) { close(); free(); return; }
  } catch (e) { finish(false); ear.set({ state: 'idle', error: (e as Error).message }); return; }
  end = () => finish(ear.v.at > 1); ear.set({ state: 'count' }); un = ui.sub(() => { if (!ui.v.playing || ui.v.pat !== pat || ui.v.ch !== ch) end?.(); }); for (const t of mic.getTracks()) t.onended = () => end?.();
}
/** Forgets the take and lets the microphone go. */
export function hush() { turn++; const e = end; end = null; e?.(); if (ui.v.trying?.key === 'sing') keepTrial(); line.l = []; ear.set({ state: 'idle', sung: null, error: '', now: 0, loud: 0 }); }
