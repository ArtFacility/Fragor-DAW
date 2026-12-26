// Makes instruments by chance and by taste: a random one of a kind, nine relatives of it, a few plain sliders over all of its layers.
import { Rng, clamp } from './dsp.ts';
import { FX, INST, blends, fromUnit, toUnit, type Def } from './defs.ts';
import { loudest } from './loud.ts';
import type { Picture } from './paint.ts';
import { render, type Bank } from './render.ts';
import { channel, fx, inst, newSong, pattern, track, whole } from './song.ts';
import type { Fx, FxType, InstLayer, InstType, Instrument, Note, Params, Sample } from './types.ts';

/** An instrument in the making: the sound with its layers, and the effects it brings along. */
export interface Make { kind: string; seed: number; inst: Instrument; fx: Fx[]; paint?: Picture } // paint: the picture that its first sound is made from
export const MORE = 3; // extra layers at most; the server checks the same
/** A knob is left at a value, falls between two, or is one of a few ("0|2"). */
type Say = number | [number, number] | string;
type Spec = [InstType, Record<string, Say>];
interface Kind { group: string; phrase: string; of: Spec[]; add?: [number, Spec, { vol: Say; tune?: Say; pan?: Say }][]; fx?: [number, FxType, Record<string, Say>][] } // add and fx: how likely, and what
const soft: [number, FxType, Record<string, Say>] = [0.5, 'chorus', { rate: [0.2, 1.2], depth: [0.2, 0.6], mix: [0.2, 0.5] }], hall = (chance: number, lo = 1.5, hi = 5): [number, FxType, Record<string, Say>] => [chance, 'reverb', { size: [lo, hi], mix: [0.1, 0.35], kind: '1|2|3' }], echo: [number, FxType, Record<string, Say>] = [0.3, 'delay', { time: '2|3|4|6', fb: [0.2, 0.5], mix: [0.12, 0.3] }], dirt: [number, FxType, Record<string, Say>] = [0.35, 'dist', { drive: [0.1, 0.5], tone: [2500, 9000], mix: [0.4, 1] }];

export const KINDS: Record<string, Kind> = {
  'Bass': { group: 'Low', phrase: 'Bass line', of: [['sub', { w1: '0|1|2', w2: '0|1|3', oct: '-1|-1|0', det: [2, 18], mix: [0.2, 0.6], cut: [180, 1400], res: [0.05, 0.6], env: [0.5, 4], fd: [0.08, 0.6], d: [0.2, 1], s: [0.3, 0.9], wide: [0, 0.3] }], ['fm', { ratio: '0.5|1|2', index: [1.5, 6], id: [0.05, 0.5], ik: [0.05, 0.4], fb: [0, 0.4], d: [0.3, 1.2], s: [0, 0.7] }]], add: [[0.5, ['sub', { w1: '2|3', w2: 3, mix: [0, 0.3], cut: [200, 700], env: 0, d: 1, s: 0.9 }], { vol: [0.4, 0.8], tune: '0|-12' }]], fx: [dirt] },
  'Sub bass': { group: 'Low', phrase: 'Bass line', of: [['sub', { w1: '2|3', w2: '2|3', mix: [0, 0.4], det: [0, 4], cut: [250, 900], env: [0, 1], d: 1, s: [0.8, 1], wide: 0, r: [0.05, 0.25], glide: [0, 0.08] }]], fx: [[0.4, 'dist', { drive: [0.05, 0.25], tone: [800, 3000], mix: [0.3, 0.8] }]] },
  'Acid': { group: 'Low', phrase: 'Bass line', of: [['sub', { w1: '0|1', mix: 0, cut: [150, 600], res: [0.65, 0.93], env: [2.5, 5.5], fd: [0.08, 0.4], d: [0.2, 0.6], s: [0.1, 0.6], glide: [0.02, 0.12], wide: 0 }]], fx: [[0.7, 'dist', { drive: [0.2, 0.7], tone: [2500, 8000], mix: [0.5, 1] }], echo] },
  'Growl': { group: 'Low', phrase: 'Bass line', of: [['fm', { ratio: '0.5|1|1|2|3', index: [4, 11], id: [0.2, 1.2], ik: [0.3, 0.8], fb: [0.3, 0.95], d: 1, s: [0.6, 1] }], ['sub', { uni: '1|2', det: [18, 45], mix: [0.6, 0.9], cut: [400, 1800], res: [0.1, 0.5], env: [0.5, 2.5], fd: [0.2, 1], s: 0.9, wide: [0.4, 0.8], oct: '-1|0' }]], add: [[0.6, ['sub', { w1: 3, w2: 3, mix: 0, cut: 400, env: 0, s: 1, d: 1 }], { vol: [0.5, 0.9], tune: '0|-12' }]], fx: [[0.7, 'dist', { drive: [0.3, 0.8], tone: [1800, 6000], mix: [0.5, 1] }], [0.35, 'phaser', { rate: [0.1, 1], depth: [0.4, 0.9], mix: [0.3, 0.6] }]] },
  'Lead': { group: 'Melody', phrase: 'Melody', of: [['sub', { w1: '0|1', w2: '0|1', oct: '0|0|1|-1', det: [4, 26], mix: [0.3, 0.7], cut: [1500, 9000], res: [0.05, 0.5], env: [0, 2.5], d: [0.3, 1], s: [0.6, 0.95], r: [0.08, 0.4], wide: [0.2, 0.9], glide: [0, 0.08], uni: '0|0|1|2' }], ['chip', { wave: '0|0|2', duty: [0.1, 0.5], pwm: [0, 0.8], vib: [0.1, 0.4], d: [0.2, 0.8], s: [0.5, 0.9] }], ['fm', { ratio: '1|2|3', index: [1, 5], ik: [0.3, 0.9], fb: [0, 0.6], d: 1, s: [0.6, 1], fine: [2, 12] }]], add: [[0.4, ['chip', { wave: 0, duty: [0.1, 0.5], vib: [0.1, 0.3], s: 0.7, d: 0.4 }], { vol: [0.2, 0.5], tune: '0|12|-12|7' }]], fx: [echo, hall(0.45), soft, dirt] },
  'Chip': { group: 'Melody', phrase: 'Melody', of: [['chip', { wave: '0|0|0|1|2', duty: '0.125|0.25|0.5', pwm: [0, 0.6], arp: '0|0|0|1|2|3|5', rate: [12, 48], vib: [0, 0.4], sweep: '0|0|0|-12|7|12', swt: [0.02, 0.15], d: [0.08, 0.6], s: [0, 0.8], r: [0.02, 0.3] }]], add: [[0.35, ['chip', { wave: '0|1', duty: '0.125|0.5', d: [0.1, 0.5], s: [0, 0.7] }], { vol: [0.3, 0.6], tune: '12|-12|7|0.12' }]], fx: [[0.3, 'crush', { bits: [4, 10], rate: [6000, 22000], mix: [0.4, 1] }], echo] },
  'Pluck': { group: 'Melody', phrase: 'Melody', of: [['sub', { w1: '0|1|2', w2: '0|1', uni: '0|0|1|2', det: [4, 22], mix: [0.2, 0.8], cut: [300, 1600], res: [0.05, 0.6], env: [2, 5.5], fd: [0.05, 0.35], d: [0.15, 0.6], s: [0, 0.12], r: [0.1, 0.5], wide: [0.2, 0.9] }], ['fm', { ratio: '1|2|3|4|6', index: [1, 5], id: [0.03, 0.25], ik: [0, 0.1], d: [0.3, 1.2], s: 0, r: [0.1, 0.6], fine: [0, 8] }]], add: [[0.35, ['fm', { ratio: '3|5|7', index: [1, 3], id: 0.05, ik: 0, d: [0.05, 0.25], s: 0 }], { vol: [0.15, 0.4], tune: '0|12' }]], fx: [echo, hall(0.6), soft] },
  'Whistle and flute': { group: 'Melody', phrase: 'Melody', of: [['sub', { w1: '2|3', w2: '2|3', mix: [0.1, 0.4], noise: [0.02, 0.2], a: [0.03, 0.14], cut: [1500, 7000], env: [0, 0.8], d: 1, s: [0.8, 1], r: [0.08, 0.35], det: [0, 6], glide: [0, 0.07], wide: 0.1 }], ['chip', { wave: 1, a: [0.02, 0.08], vib: [0.15, 0.5], vrate: [4, 6.5], s: 0.9, d: 0.5, r: 0.15 }]], fx: [hall(0.8)] },
  'Electric piano': { group: 'Keys', phrase: 'Chords', of: [['fm', { ratio: '1|1|2|14', index: [0.8, 3], id: [0.2, 0.9], ik: [0.08, 0.35], d: [1.2, 3.5], s: [0, 0.15], r: [0.15, 0.6], fine: [2, 9] }]], add: [[0.6, ['fm', { ratio: '7|10|12', index: [0.6, 2], id: [0.04, 0.15], ik: 0, d: [0.1, 0.5], s: 0 }], { vol: [0.12, 0.35] }]], fx: [soft, [0.3, 'phaser', { rate: [0.2, 1], depth: 0.6, mix: [0.2, 0.45] }], hall(0.4, 0.8, 2.5)] },
  'Organ': { group: 'Keys', phrase: 'Chords', of: [['fm', { ratio: '1|2|3|4', index: [0.6, 2.4], ik: 1, d: 1, s: 1, a: [0.002, 0.03], r: [0.04, 0.2], fine: [1, 8] }], ['sub', { w1: 3, w2: '1|2|3', oct: '1|2', mix: [0.3, 0.6], det: [0, 5], cut: [2000, 9000], env: 0, s: 1, d: 1, a: 0.005, r: 0.08 }]], add: [[0.8, ['sub', { w1: 3, w2: 3, oct: 1, mix: 0.5, cut: 8000, env: 0, s: 1, d: 1 }], { vol: [0.25, 0.6], tune: '12|19|-12' }]], fx: [[0.6, 'chorus', { rate: [3, 6], depth: [0.1, 0.35], mix: [0.3, 0.5] }], dirt, hall(0.4)] },
  'Clavinet and harpsichord': { group: 'Keys', phrase: 'Chords', of: [['fm', { ratio: '2|3|4', index: [3, 7], id: [0.15, 0.6], ik: [0.1, 0.35], fb: [0, 0.4], d: [0.5, 1.4], s: 0, r: [0.05, 0.15] }], ['sub', { w1: 1, w2: 0, mix: [0.1, 0.5], oct: '0|1', cut: [900, 3500], res: [0.2, 0.6], env: [1, 3], fd: [0.1, 0.4], d: [0.3, 0.9], s: 0, r: 0.08 }]], fx: [[0.4, 'phaser', { rate: [0.3, 2], depth: 0.6, mix: 0.4 }], hall(0.3, 0.5, 2)] },
  'Bell': { group: 'Keys', phrase: 'Melody', of: [['fm', { ratio: [1.4, 11], index: [1.5, 6], id: [0.4, 2], ik: [0, 0.15], d: [1.5, 5], s: 0, r: [0.8, 3], fine: [0, 14] }], ['fm', { ratio: '3.5|7|5.4|2.76', index: [1, 4], id: [0.2, 1.2], ik: [0, 0.1], d: [1, 4], s: 0, r: [0.8, 2.5], fine: [2, 10] }]], add: [[0.5, ['fm', { ratio: '4|6|9', index: [0.5, 2], id: 0.2, ik: 0, d: [0.6, 2], s: 0, r: 1 }], { vol: [0.2, 0.5], tune: '12|0|19' }]], fx: [hall(0.8, 2, 7), echo] },
  'Mallet': { group: 'Keys', phrase: 'Melody', of: [['fm', { ratio: '4|6|10|3', index: [0.6, 2.2], id: [0.02, 0.09], ik: 0, d: [0.25, 1], s: 0, r: [0.15, 0.6], fine: [0, 5] }]], add: [[0.4, ['sub', { w1: 3, w2: 3, noise: [0.2, 0.8], cut: [1500, 5000], env: 0, d: [0.01, 0.04], s: 0, r: 0.03 }], { vol: [0.2, 0.5] }]], fx: [hall(0.6, 0.8, 3)] },
  'Strings': { group: 'Long', phrase: 'Held chord', of: [['sub', { uni: '1|2|1', w1: 0, w2: 0, a: [0.08, 0.5], d: 1, s: [0.85, 1], r: [0.3, 1], cut: [1600, 6000], res: [0, 0.2], env: [0, 0.8], fd: [0.4, 2], det: [10, 24], mix: [0.6, 0.85], wide: [0.6, 1] }]], add: [[0.5, ['sub', { w1: 0, w2: 0, a: [0.1, 0.4], s: 0.9, d: 1, r: 0.6, cut: [1500, 4000], env: 0, det: 12, wide: 0.8 }], { vol: [0.3, 0.6], tune: '12|-12' }]], fx: [hall(0.9, 1.5, 5), soft] },
  'Brass': { group: 'Long', phrase: 'Chords', of: [['sub', { uni: '0|1', w1: 0, w2: 0, a: [0.02, 0.09], d: [0.4, 1.2], s: [0.65, 0.9], r: [0.1, 0.35], cut: [350, 1100], res: [0.05, 0.3], env: [2, 3.6], fd: [0.3, 0.9], det: [4, 14], mix: [0.4, 0.7], wide: [0.2, 0.7], oct: '0|0|-1' }]], fx: [hall(0.5), soft] },
  'Pad': { group: 'Long', phrase: 'Held chord', of: [['sub', { w1: '0|1|2', w2: '0|0|1|2', uni: '0|1|2', a: [0.3, 1.6], d: 2, s: [0.75, 1], r: [0.8, 3], cut: [500, 3200], res: [0, 0.45], env: [-1, 1.5], fd: [1, 4], det: [8, 30], mix: [0.4, 0.8], wide: [0.6, 1], noise: [0, 0.08], oct: '0|0|1|-1' }], ['fm', { ratio: '1|2|3|5', index: [0.5, 2], id: [1, 4], ik: [0.4, 1], a: [0.3, 1.2], d: 2, s: 0.9, r: [1, 3], fine: [6, 18] }]], add: [[0.7, ['fm', { ratio: '2|5|7', index: [0.4, 1.4], ik: 0.7, a: [0.4, 1.5], d: 2, s: 0.7, r: 2, fine: [8, 18] }], { vol: [0.15, 0.4], tune: '0|12' }], [0.35, ['sub', { w1: 3, w2: 3, mix: 0.2, a: 0.4, s: 1, d: 1, r: 1.5, cut: 500, env: 0 }], { vol: [0.3, 0.6], tune: -12 }]], fx: [hall(0.9, 3, 9), soft, [0.25, 'phaser', { rate: [0.05, 0.3], depth: 0.7, mix: 0.4 }]] },
  'Choir and voices': { group: 'Long', phrase: 'Held chord', of: [['sub', { w1: '1|2', w2: '2|0', a: [0.15, 0.7], d: 1, s: 0.95, r: [0.5, 1.6], cut: [900, 2800], res: [0.2, 0.6], env: [-0.5, 0.3], noise: [0.05, 0.2], det: [10, 24], wide: [0.7, 1], mix: [0.4, 0.7] }], ['fm', { ratio: '2|3', index: [0.6, 1.4], ik: [0.6, 0.9], a: [0.2, 0.7], d: 1, s: 0.9, r: [0.8, 2], fine: [8, 18] }]], fx: [hall(1, 2, 7), soft] },
  'Drone': { group: 'Long', phrase: 'Held note', of: [['sub', { w1: '0|1|2', w2: '0|1', uni: '0|1|2', a: [0.8, 3], d: 3, s: 1, r: [1.5, 5], cut: [120, 900], res: [0.1, 0.7], env: [-1, 2], fd: [2, 4], det: [15, 50], oct: '-1|0|-2', noise: [0.02, 0.3], wide: [0.6, 1] }], ['fm', { ratio: [0.3, 3.7], index: [2, 9], id: 4, ik: [0.5, 1], fb: [0, 0.6], a: [0.8, 3], d: 3, s: 1, r: [1.5, 5], fine: [4, 20] }]], add: [[0.8, ['fm', { ratio: [0.5, 7], index: [0.5, 4], ik: 0.8, a: [1, 3.5], d: 3, s: 0.8, r: 3, fine: 15 }], { vol: [0.15, 0.5], tune: '0|7|12|0.3|-12' }]], fx: [hall(1, 4, 11), [0.4, 'flanger', { rate: [0.03, 0.2], depth: 0.8, fb: [0.3, 0.8], mix: 0.4 }], dirt] },
  'Kick': { group: 'Drums', phrase: 'Beat', of: [['drum', { kind: 0, tune: [-9, 5], decay: [0.18, 1.1], punch: [0.2, 1], tone: [0, 0.9], drive: [0, 0.7] }]], add: [[0.35, ['chip', { wave: '0|3', sweep: [6, 24], swt: [0.01, 0.05], d: [0.01, 0.06], s: 0 }], { vol: [0.1, 0.4] }]] },
  'Snare': { group: 'Drums', phrase: 'Beat', of: [['drum', { kind: 1, tune: [-7, 9], decay: [0.08, 0.6], punch: [0.1, 1], tone: [0.2, 0.95], drive: [0, 0.6] }]], add: [[0.45, ['drum', { kind: 3, tune: [-5, 7], decay: [0.08, 0.35], punch: 0.5, tone: [0.2, 0.9], drive: 0.1 }], { vol: [0.2, 0.7] }]], fx: [hall(0.35, 0.3, 1.4)] },
  'Hat': { group: 'Drums', phrase: 'Hats', of: [['drum', { kind: 2, tune: [-9, 14], decay: [0.04, 0.9], punch: [0, 0.9], tone: [0.3, 1], drive: [0, 0.4] }], ['chip', { wave: 3, d: [0.02, 0.12], s: 0, sweep: [-6, 14], swt: 0.05 }]] },
  'Clap': { group: 'Drums', phrase: 'Beat', of: [['drum', { kind: 3, tune: [-9, 9], decay: [0.08, 0.7], punch: [0.2, 1], tone: [0.1, 0.95], drive: [0, 0.5] }]], add: [[0.3, ['drum', { kind: 1, tune: [0, 9], decay: 0.1, punch: 0.4, tone: 0.8, drive: 0 }], { vol: [0.2, 0.5] }]], fx: [hall(0.4, 0.3, 1.6)] },
  'Tom and percussion': { group: 'Drums', phrase: 'Beat', of: [['drum', { kind: 4, tune: [-12, 15], decay: [0.12, 1.4], punch: [0, 0.9], tone: [0, 0.7], drive: [0, 0.4] }], ['fm', { ratio: [1.2, 6], index: [1, 7], id: [0.02, 0.12], ik: 0, d: [0.05, 0.35], s: 0, r: 0.1, fb: [0, 0.7] }]], fx: [hall(0.3, 0.3, 1.5)] },
};

/** What an instrument is heard with: notes in steps at 120 beats a minute, and how long it all takes. */
export const PHRASES: Record<string, { notes: [number, number, number, number?][]; len: number }> = { // time, length, key above the root, strength
  'Soft, middle, hard': { notes: [[0, 3, 0, 0.15], [5, 3, 0, 0.55], [10, 3, 0, 1]], len: 16 },
  'One note': { notes: [[0, 4, 0]], len: 8 }, 'Held note': { notes: [[0, 14, 0]], len: 16 },
  'Chords': { notes: [[0, 5, 0], [0, 5, 4], [0, 5, 7], [6, 1.5, -3], [6, 1.5, 0], [6, 1.5, 4], [8, 6, -7], [8, 6, 0], [8, 6, 9]], len: 16 }, 'Held chord': { notes: [[0, 14, -12], [0, 14, 0], [0, 14, 7], [0, 14, 16]], len: 16 },
  'Melody': { notes: [[0, 2, 0], [2, 2, 3], [4, 1, 7], [5, 1, 5], [6, 2, 3, 0.65], [8, 1.5, 7], [10, 1, 10, 0.95], [11, 1, 12], [12, 4, 7]], len: 16 },
  'Bass line': { notes: [[0, 2, -24], [3, 1, -24, 0.65], [4, 1.5, -12], [6, 2, -24], [8, 2, -21], [11, 1, -21, 0.65], [12, 1.5, -17], [14, 2, -14]], len: 16 },
  'Beat': { notes: [[0, 1, 0], [4, 1, 0], [7, 1, 0, 0.55], [8, 1, 0], [12, 1, 0], [14, 1, 0, 0.6]], len: 16 }, 'Hats': { notes: Array.from({ length: 8 }, (_, i) => [i * 2, 1, 0, i % 2 ? 0.5 : 0.85] as [number, number, number, number]), len: 16 },
};

const say = (v: Say, r: Rng, d?: Def): number => { if (typeof v === 'number') return v; if (typeof v === 'string') { const l = v.split('|'); return +l[Math.floor(r.next() * l.length)]!; } const u = r.next(); return d ? fromUnit(d, toUnit(d, v[0]) + (toUnit(d, v[1]) - toUnit(d, v[0])) * u) : v[0] + (v[1] - v[0]) * u; };
const tell = (defs: Def[], o: Record<string, Say>, r: Rng): Params => Object.fromEntries(defs.map(d => [d.k, o[d.k] === undefined ? d.def : clamp(say(o[d.k]!, r, d), d.min, d.max)]));
const synth = ([type, o]: Spec, r: Rng): Instrument => ({ type, p: tell(INST[type].defs, o, r) });
/** A new instrument of a kind. The same seed gives the same one, but for the ids of its effects. */
export function newMake(kind: string, seed: number): Make {
  const r = new Rng(seed * 7919 + 11), k = KINDS[kind]!, i = synth(k.of[Math.floor(r.next() * k.of.length)]!, r), more: InstLayer[] = [];
  for (const [chance, s, at] of k.add ?? []) if (r.next() < chance && more.length < MORE) more.push({ inst: synth(s, r), vol: say(at.vol, r), pan: at.pan === undefined ? 0 : say(at.pan, r), tune: at.tune === undefined ? 0 : say(at.tune, r) });
  return { kind, seed, inst: more.length ? { ...i, more } : i, fx: (k.fx ?? []).filter(([c]) => r.next() < c).map(([, t, o]) => { const f = fx(t); return { ...f, p: { ...f.p, ...Object.fromEntries(Object.entries(o).map(([q, v]) => { const d = FX[t].defs.find(x => x.k === q)!; return [q, clamp(say(v, r, d), d.min, d.max)]; })) } }; }) };
}
export const emptyMake = (): Make => ({ kind: '', seed: 1, inst: inst('sub', { mix: 0, env: 0, cut: 12000, res: 0, wide: 0, s: 1 }), fx: [] });
/** Drums sound at one pitch on every key that matters; the rest is played. */
export const isHit = (i: Instrument) => i.type === 'drum';

// ---- Soft and hard: another place for some knobs when a note is quiet ----
const every = (i: Instrument, f: (x: Instrument) => Instrument): Instrument => ({ ...f(i), ...(i.more ? { more: i.more.map(m => ({ ...m, inst: f(m.inst) })) } : {}) });
export const hasSoft = (i: Instrument) => !!i.soft || !!i.more?.some(m => m.inst.soft);
const MILD: Record<InstType, Record<string, (u: number) => number>> = { // what changes in a quiet note, along the travel of the knob: duller, less bite, a slower start
  sub: { cut: u => u * 0.72, env: u => u + (5 / 12 - u) * 0.4, noise: u => u * 0.6, a: u => u + 0.05 }, fm: { index: u => u * 0.45, fb: u => u * 0.5, a: u => u + 0.05 }, chip: { a: u => u + 0.18, vib: u => u * 0.6, duty: u => u + (1 - u) * 0.4 },
  drum: { punch: u => u * 0.5, tone: u => u * 0.6, drive: u => u * 0.3, decay: u => u * 0.92 }, sample: { cut: u => Math.min(u, 0.96) * 0.75, a: u => u + 0.04 }, multi: { cut: u => Math.min(u, 0.96) * 0.75 },
};
const mild = (x: Instrument): Instrument => ({ ...x, soft: Object.fromEntries(Object.entries(MILD[x.type]).map(([k, f]) => { const d = INST[x.type].defs.find(q => q.k === k)!; return [k, fromUnit(d, clamp(f(toUnit(d, x.p[k] ?? d.def)), 0, 1))]; })) });
/** Gives an instrument and its layers a soft end to start from. Those that have one keep it. */
export const addSoft = (i: Instrument): Instrument => every(i, x => (x.soft ? x : mild(x)));
export const dropSoft = (i: Instrument): Instrument => every(i, ({ soft: _, ...x }) => x);
/** The soft end of a child: as far from its hard end as in its parents, give or take. */
function softOf(c: Instrument, a: Instrument, b: Instrument, r: Rng, by: number): Instrument {
  const from = [a, b].filter(x => x.soft && x.type === c.type), { soft: _, ...o } = c; if (!a.soft && !b.soft) return c; if (!from.length) return mild(o);
  const soft: Params = {}; for (const d of INST[c.type].defs) { if (!blends(d)) continue; const x = from[Math.floor(r.next() * from.length)]!, s = x.soft![d.k]; if (s === undefined) continue; const u = toUnit(d, c.p[d.k] ?? d.def) + (toUnit(d, s) - toUnit(d, x.p[d.k] ?? d.def)); soft[d.k] = fromUnit(d, clamp(u + (r.next() < 0.5 ? r.bi() * r.next() * by * 0.4 : 0), 0, 1)); } return { ...o, soft };
}

// ---- Relatives ----
const FIXED = new Set(['root', 'start', 'end', 'loop', 'rev', 'kind', 'arp']); // changing these makes another thing of it
function cross(defs: Def[], a: Params, b: Params, r: Rng, by: number): Params {
  const o: Params = {}; for (const d of defs) {
    const x = a[d.k] ?? d.def, y = b[d.k] ?? d.def; if (d.opts || FIXED.has(d.k) || d.k === 'oct') { o[d.k] = r.next() < 0.5 ? x : y; if (d.opts && !FIXED.has(d.k) && r.next() < by * 0.12) o[d.k] = Math.floor(r.next() * d.opts.length); continue; }
    const u = toUnit(d, x), v = toUnit(d, y), w = r.next() < 0.4 ? r.next() : Math.round(r.next()), m = u + (v - u) * w; o[d.k] = fromUnit(d, clamp(m + (r.next() < 0.55 ? r.bi() * r.next() * by * 0.55 : 0), 0, 1));
  } return o;
}
const mixed = (a: Instrument, b: Instrument, r: Rng, by: number): Instrument => { const { more: _, gain: __, ...c } = r.next() < 0.5 ? a : b; return softOf({ ...c, p: a.type === b.type ? cross(INST[a.type].defs, a.p, b.p, r, by) : cross(INST[c.type].defs, c.p, c.p, r, by) }, a, b, r, by); };
/** A child of one or two instruments: every knob comes from either, then strays. by: 0..1. */
export function breedMake(a: Make, b: Make | null, seed: number, by: number): Make {
  const r = new Rng(seed * 6007 + 5), o = b ?? a, i = mixed(a.inst, o.inst, r, by), x = a.inst.more ?? [], y = o.inst.more ?? [], more: InstLayer[] = [];
  for (let j = 0; j < Math.max(x.length, y.length); j++) { const p = x[j], q = y[j]; if (!p || !q) { if (r.next() < 0.6) more.push(structuredClone((p ?? q)!)); continue; } const c = r.next() < 0.5 ? p : q; more.push({ ...c, inst: mixed(p.inst, q.inst, r, by), vol: clamp(p.vol + (q.vol - p.vol) * r.next() + r.bi() * by * 0.25, 0.05, 1.5) }); }
  const k = KINDS[a.kind]; if (!more.length && k?.add && r.next() < by * 0.35) { const [, s, at] = k.add[Math.floor(r.next() * k.add.length)]!; more.push({ inst: synth(s, r), vol: say(at.vol, r), pan: 0, tune: at.tune === undefined ? 0 : say(at.tune, r) }); }
  const f = (r.next() < 0.5 ? a : o).fx.map(e => ({ ...e, p: Object.fromEntries(FX[e.type].defs.map(d => { const v = e.p[d.k] ?? d.def; return [d.k, d.opts || r.next() < 0.5 ? v : fromUnit(d, clamp(toUnit(d, v) + r.bi() * by * 0.25, 0, 1))]; })) }));
  return { kind: a.kind, seed, inst: more.length ? { ...i, more } : i, fx: f, ...(a.paint ?? o.paint ? { paint: a.paint ?? o.paint! } : {}) };
}
export const nudgeMake = (m: Make, seed: number) => breedMake(m, null, seed, 0.22);

// ---- A few plain sliders over all layers ----
const pairs = (o: Partial<Record<InstType, string[]>>) => o;
export const MACROS: { name: string; tip: string; of: Partial<Record<InstType, string[]>> }[] = [
  { name: 'Brightness', tip: 'Dull or sharp', of: pairs({ sub: ['cut'], fm: ['index'], sample: ['cut'], multi: ['cut'], drum: ['tone'] }) },
  { name: 'Bite', tip: 'How hard each note starts', of: pairs({ sub: ['env', 'res'], fm: ['fb'], chip: ['duty'], drum: ['punch'] }) },
  { name: 'Soft start', tip: 'From struck to swelling', of: pairs({ sub: ['a'], fm: ['a'], chip: ['a'], sample: ['a'], multi: ['a'] }) },
  { name: 'Body', tip: 'How much of a held note stays', of: pairs({ sub: ['s'], fm: ['s', 'ik'], chip: ['s'], sample: ['s'] }) },
  { name: 'Length', tip: 'How long it takes to fade', of: pairs({ sub: ['d', 'r'], fm: ['d', 'r'], chip: ['d', 'r'], sample: ['r'], multi: ['r'], drum: ['decay'] }) },
  { name: 'Movement', tip: 'Wavering and drifting', of: pairs({ sub: ['det'], fm: ['fine'], chip: ['vib', 'pwm'], multi: ['vib'] }) },
  { name: 'Width', tip: 'From one point to all around', of: pairs({ sub: ['wide'] }) },
  { name: 'Dirt', tip: 'Noise and drive', of: pairs({ sub: ['noise'], drum: ['drive'] }) },
];
const parts = (i: Instrument) => [i, ...(i.more ?? []).map(m => m.inst)], hits = (i: Instrument, m: number) => parts(i).flatMap(x => (MACROS[m]!.of[x.type] ?? []).map(k => { const d = INST[x.type].defs.find(q => q.k === k)!; return toUnit(d, x.p[k] ?? d.def); }));
/** Where a slider stands, 0..1, or undefined if no layer has anything it could move. */
export const macro = (i: Instrument, m: number): number | undefined => { const l = hits(i, m); return l.length ? l.reduce((a, b) => a + b, 0) / l.length : undefined; };
/** Moves it: every layer goes the same way, and the ends are reached together. */
export function setMacro(i: Instrument, m: number, to: number): Instrument {
  const was = macro(i, m); if (was === undefined) return i; const go = (u: number) => (to >= was ? u + (1 - u) * (was < 1 ? (to - was) / (1 - was) : 0) : u * (was > 0 ? to / was : 0));
  const one = (x: Instrument): Instrument => { const ks = MACROS[m]!.of[x.type]; if (!ks) return x; const p = { ...x.p }; const soft = x.soft && { ...x.soft }; for (const k of ks) { const d = INST[x.type].defs.find(q => q.k === k)!, f = (v: number) => fromUnit(d, clamp(go(toUnit(d, v)), 0, 1)); p[k] = f(p[k] ?? d.def); if (soft?.[k] !== undefined) soft[k] = f(soft[k]!); } return { ...x, p, ...(soft ? { soft } : {}) }; };
  return { ...one(i), ...(i.more ? { more: i.more.map(l => ({ ...l, inst: one(l.inst) })) } : {}) };
}

// ---- Hearing it ----
const NONE: Bank = { samples: new Map(), multis: new Map() };
/** Plays a phrase on an instrument, as a song would. */
export function playMake(m: Pick<Make, 'inst' | 'fx'>, phrase: string, bank: Bank = NONE, root = 60, tail = 2.5): Sample {
  const ph = PHRASES[phrase] ?? PHRASES['One note']!, s = newSong('x'), c = { ...channel('c', whole(m.inst), '#fff'), fx: m.fx }, notes: Note[] = ph.notes.map(([t, d, k, v]) => ({ t, d, k: root + (isHit(m.inst) ? 0 : k), v: v ?? 0.8 })), p = pattern('p', '#fff', ph.len, { [c.id]: notes }, 'p'), t = track('t', '#fff'); t.clips = [{ id: 'c', p: 'p', t: 0, l: ph.len, o: 0 }];
  return render({ ...s, channels: [c], patterns: [p], tracks: [t], sends: [], master: { name: 'm', vol: 1, fx: [] } }, bank, { mode: { kind: 'range', from: 0, to: ph.len }, tail, quiet: true });
}
const rootOf = (m: Make) => (KINDS[m.kind]?.phrase === 'Bass line' ? 40 : 60);
/** Sets its level so that every instrument comes out about as loud as the ready-made ones. */
export function levelled(m: Make, bank?: Bank): Make {
  const { gain: _, ...i } = m.inst, g = KINDS[m.kind]?.group, want = g === 'Drums' ? (m.kind === 'Kick' ? -15 : m.kind === 'Hat' ? -24 : -18) : g === 'Low' ? -19 : -21, now = loudest(playMake({ ...m, inst: i }, 'One note', bank, rootOf(m), 1));
  return { ...m, inst: { ...i, gain: now < -70 ? 1 : +clamp(Math.pow(10, (want - now) / 20), 0.02, 6).toFixed(3) } };
}
