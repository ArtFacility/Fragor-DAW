import { FX, INST, defaults } from './defs.ts';
import { withIds } from './ops.ts';
import type { Channel, Fx, FxType, InstType, Instrument, Note, Params, Pattern, Song, Track } from './types.ts';

export const COLORS = ['#D4A052', '#6F9BD6', '#C77FA8', '#5FA8A3', '#7FAE8B', '#D98A78', '#A79AE0', '#B8B06A'];
export const uid = () => Math.random().toString(36).slice(2, 9);
export const inst = (type: InstType, p: Params = {}, label?: string, sample?: string): Instrument => ({ type, p: { ...defaults(INST[type].defs), ...p }, ...(label ? { label } : {}), ...(sample ? { sample } : {}) });
export const fx = (type: FxType, p: Params = {}): Fx => ({ id: uid(), type, on: true, p: { ...defaults(FX[type].defs), ...p } });
export const channel = (name: string, i: Instrument, color: string, vol = 0.8, id = uid()): Channel => ({ id, name, color, inst: i, vol, pan: 0, mute: false, solo: false, fx: [] });
export const pattern = (name: string, color: string, len = 16, notes: Record<string, Note[]> = {}, id = uid()): Pattern => ({ id, name, color, len, notes });
export const track = (name: string, color: string, id = uid()): Track => ({ id, name, color, vol: 0.8, pan: 0, mute: false, solo: false, fx: [], sends: [0, 0], clips: [] });
export const ROOT = 60; // the key a click in the channel rack plays

export function newSong(name: string, project = ''): Song {
  const c = [channel('Kick', inst('drum', { kind: 0 }), COLORS[0]!), channel('Snare', inst('drum', { kind: 1, decay: 0.25 }), COLORS[0]!), channel('Hat', inst('drum', { kind: 2, decay: 0.15 }), COLORS[0]!, 0.6), channel('Bass', inst('sub', { cut: 700, env: 2.5, oct: -1, a: 0.002 }), COLORS[1]!), channel('Lead', inst('chip', { duty: 0.25, vib: 0.15 }), COLORS[2]!)];
  return { version: 1, name, project, bpm: 120, swing: 0, key: 9, scale: 'minor', channels: c, patterns: [pattern('Pattern 1', COLORS[0]!)], tracks: Array.from({ length: 6 }, (_, i) => track('Track ' + (i + 1), COLORS[i % COLORS.length]!)), autos: [], sections: [],
    sends: [{ name: 'Room', vol: 0.8, fx: [fx('reverb', { mix: 1, size: 1.8 })] }, { name: 'Echo', vol: 0.8, fx: [fx('delay', { mix: 1 })] }], master: { name: 'Master', vol: 0.8, fx: [fx('limit', { gain: 5 })] } };
}
/** An instrument with every knob it has today. */
export const whole = (i: Instrument): Instrument => ({ ...i, p: { ...defaults(INST[i.type].defs), ...i.p }, ...(i.more ? { more: i.more.map(m => ({ ...m, inst: { ...m.inst, p: { ...defaults(INST[m.inst.type].defs), ...m.inst.p } } })) } : {}) });
/** Brings a stored song up to date: knobs added since it was saved get their usual value, and notes the ids they need for editing together. */
export function migrate(s: Song): Song {
  if (s.version !== 1) throw new Error('This song was saved by a newer Fragor. Reload the page.');
  if (![s.channels, s.patterns, s.tracks, s.sends].every(l => Array.isArray(l)) || !s.channels.length || !s.patterns.length || !s.tracks.length || !s.master) throw new Error('This song file is damaged and cannot be opened. It was left as it is.');
  const fxs = (l: Fx[]) => l.filter(f => FX[f.type]).map(f => ({ ...f, p: { ...defaults(FX[f.type].defs), ...f.p } }));
  return withIds({ ...s, channels: s.channels.map(c => ({ ...c, inst: whole(c.inst), fx: fxs(c.fx) })), tracks: s.tracks.map(t => ({ ...t, fx: fxs(t.fx) })), sends: s.sends.map(b => ({ ...b, fx: fxs(b.fx) })), master: { ...s.master, fx: fxs(s.master.fx) }, sections: s.sections ?? [], autos: s.autos ?? [] });
}
