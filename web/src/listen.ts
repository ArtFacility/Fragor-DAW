// Listening together: the server says when to play and from where, on its clock, and everybody starts at that moment.
import { doc, ui } from './store.ts';
import { onTick, playAt, shared, stopNow, where } from './audio.ts';
import { me, onPlay, party, playAll, serverNow, type Transport } from './live.ts';
import type { PlayMode } from '../../engine/types.ts';

let now: { t: number; pos: number; bpm: number; mode: PlayMode } | null = null, fixed = 0; // t: performance time at which pos sounds
const span = (m: PlayMode): [number, number] => (m.kind === 'pattern' ? [0, doc.v.song.patterns.find(p => p.id === m.id)?.len ?? 16] : [m.from, m.to]);
const wrap = (m: PlayMode, p: number) => { const [a, b] = span(m), l = Math.max(1, b - a); return a + ((((p - a) % l) + l) % l); };
/** The position that should sound at a moment. */
const at = (t: number) => (now ? now.pos + (t - now.t) / 1000 * now.bpm / 15 : 0);
shared.on = () => party.v.state === 'live' && !!me()?.listen;
shared.ask = (playing, pos, mode) => playAll({ playing, pos, mode });
function follow(t: Transport) {
  if (!me()?.listen) return; if (!t.playing || !t.mode) { now = null; if (ui.v.playing) stopNow(); return; }
  now = { t: performance.now() + (t.at - serverNow()), pos: t.pos, bpm: doc.v.song.bpm, mode: t.mode }; start();
}
/** Starts at the agreed moment, or as soon as possible at the place where the others are by then. */
function start() { if (!now) return; const n = now; fixed = performance.now(); void playAt(n.mode, t => wrap(n.mode, at(t)), n.t).then(() => { if (now === null) stopNow(); }).catch(() => {}); }
onPlay.add(follow);
doc.sub(() => { const b = doc.v.song.bpm; if (now && b !== now.bpm) { const t = performance.now(); now = { ...now, t, pos: at(t), bpm: b }; } });
ui.sub(() => { if (!ui.v.playing) now = null; });
// Clocks of sound cards differ a little: whoever drifts more than an eighth of a second starts again in place.
onTick.add(() => { if (!now || !shared.on() || !ui.v.playing || performance.now() - fixed < 4000 || performance.now() < now.t) return; const w = where(); if (!w) return; const [a, b] = span(now.mode), l = Math.max(1, b - a); let d = w.pos - wrap(now.mode, at(w.t)); d -= Math.round(d / l) * l; if (Math.abs(d) * 15 / now.bpm > 0.12) start(); });
