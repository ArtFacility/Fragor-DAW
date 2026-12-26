// The Effects room's generator: layers of simple sound sources under eight sliders that shape the whole.
import { Rng, Svf, TAU, clamp, pulse, read, saw, tri } from './dsp.ts';
import { checked, renderPaint, type Picture } from './paint.ts';
import { render } from './render.ts';
import { channel, inst, newSong, pattern } from './song.ts';
import { defaults, FX } from './defs.ts';
import type { Fx, FxType, Instrument, Multi, Note, Params, Sample } from './types.ts';

export type LayerType = 'tone' | 'noise' | 'pops' | 'shards' | 'sample' | 'voice' | 'synth' | 'paint';
/** Drawn by hand, read from left to right over the layer's life, 0..1. pitch and cut: the middle changes nothing. */
export interface Curves { pitch?: number[]; vol?: number[]; cut?: number[] }
export interface Layer {
  id: string; name: string; type: LayerType; on: boolean;
  level: number; // 0..100
  pitch: number; // semitones
  delay: number; // seconds
  attack: number; // seconds
  decay: number; // 10..300, percent of the whole sound's length
  cut: number; // 0..100 brightness of this layer
  wave: number; // tone: 0 sine, 1 triangle, 2 square, 3 saw. noise: 0 plain, 1 rumbling, 2 crackling
  drop: number; // semitones the layer falls (negative: rises) over the sound
  sample?: string; from: number; to: number; back: boolean; // sample: trim 0..1, reversed
  rate?: number; // voice: syllables a second. pops and shards: how many a second
  inst?: Instrument; fx?: Fx[]; run?: Note[]; beat?: number; // synth: an instrument, its notes in steps, and how long a step lasts
  pic?: Picture; // paint: the picture it sounds like
  curve?: Curves;
}
export const SHAPE = ['Pitch', 'Pitch drop', 'Length', 'Punch', 'Grit', 'Brightness', 'Wobble', 'Crush'] as const;
export interface Patch { kind: string; seed: number; shape: number[]; layers: Layer[]; spread: number; count: number; fx?: Fx[]; loud?: number; loop?: number; set?: boolean } // fx: the finishing chain. loud: LUFS to be brought to (none: peaks at -1 dB). loop: seconds of a seamless loop. set: the variations are a family of interface sounds

const lay = (name: string, type: LayerType, o: Partial<Layer> = {}): Layer => ({ id: name.toLowerCase().replace(/\W/g, ''), name, type, on: true, level: 75, pitch: 0, delay: 0, attack: 0.001, decay: 100, cut: 50, wave: 0, drop: 0, from: 0, to: 1, back: false, ...o });
type Kind = [number[], Layer[], Partial<Patch>?];
const eff = (type: FxType, p: Params): Fx => ({ id: 'fx' + type, type, on: true, p: { ...defaults(FX[type].defs), ...p } }), syn = (name: string, i: Instrument, run: Note[], o: Partial<Layer> = {}) => lay(name, 'synth', { cut: 100, inst: i, run, beat: 0.1, ...o });
const nt = (t: number, k: number, d = 1, v = 0.8): Note => ({ t, d, k, v }), of = <T,>(r: Rng, l: readonly T[]) => l[Math.floor(r.next() * l.length)]!, swell = (r: Rng, lo: number) => { const a = r.next(), b = r.next(); return Array.from({ length: 33 }, (_, i) => clamp(0.5 + lo / 2 + (0.5 - lo / 2) * (Math.sin(TAU * (i / 32 + a)) * 0.6 + Math.sin(TAU * (i / 16 + b)) * 0.4), 0, 1)); };
const bell = () => inst('fm', { ratio: 3.5, index: 2.4, id: 0.3, d: 0.9, s: 0, r: 0.5 }), chip = (o: Params = {}) => inst('chip', { duty: 0.25, d: 0.12, s: 0.5, r: 0.05, ...o });
const CHORD = [[0, 4, 7, 12], [0, 3, 7, 12], [0, 5, 7, 12], [0, 4, 9, 12], [0, 2, 7, 14]];
export const KINDS: Record<string, Kind | ((r: Rng) => Kind)> = {
  Splat: [[26, 62, 38, 60, 30, 34, 45, 0], [lay('Body', 'tone', { drop: 14, decay: 60 }), lay('Squelch', 'noise', { cut: 38, drop: 18, level: 80 }), lay('Drops', 'pops', { level: 70, delay: 0.03, cut: 45, decay: 120 })]],
  Hit: [[24, 60, 26, 85, 35, 40, 0, 0], [lay('Thud', 'tone', { drop: 16, decay: 70 }), lay('Smack', 'noise', { cut: 60, decay: 30 }), lay('Dirt', 'noise', { wave: 2, level: 40, cut: 45 })]],
  Glass: [[62, 0, 52, 70, 45, 82, 0, 0], [lay('Crack', 'noise', { cut: 92, decay: 18, level: 85 }), lay('Shards', 'shards', { level: 85, pitch: 4 }), lay('Tinkle', 'shards', { level: 55, pitch: 16, delay: 0.07, decay: 150 })]],
  Wood: [[36, 12, 28, 80, 40, 48, 0, 0], [lay('Snap', 'noise', { cut: 75, decay: 14 }), lay('Knock', 'shards', { pitch: -14, decay: 45, level: 85, cut: 30 }), lay('Splinters', 'noise', { wave: 2, cut: 65, level: 60, decay: 110 })]],
  Explosion: [[12, 45, 86, 75, 85, 28, 10, 0], [lay('Boom', 'tone', { drop: 20, decay: 70 }), lay('Blast', 'noise', { cut: 42, drop: 30, level: 95 }), lay('Debris', 'noise', { wave: 2, delay: 0.12, level: 55, cut: 50, decay: 130 })]],
  Jump: [[45, 0, 30, 20, 0, 60, 0, 20], [lay('Voice', 'tone', { wave: 2, drop: -15 }), lay('Air', 'noise', { level: 18, cut: 60 })]],
  Pickup: [[74, 0, 30, 20, 0, 75, 0, 15], [lay('First', 'tone', { wave: 2, decay: 35 }), lay('Second', 'tone', { wave: 2, pitch: 7, delay: 0.07, decay: 95 })]],
  Laser: [[86, 80, 34, 30, 8, 80, 0, 25], [lay('Beam', 'tone', { wave: 3, drop: 30 }), lay('Fizz', 'noise', { level: 30, cut: 80, drop: 20 })]],
  Whoosh: [[30, 0, 52, 0, 70, 50, 20, 0], [lay('Air', 'noise', { attack: 0.14, cut: 55, drop: 12 }), lay('Low air', 'noise', { wave: 1, attack: 0.18, cut: 30, level: 50 })]],
  Footstep: [[16, 40, 14, 60, 48, 30, 0, 0], [lay('Heel', 'tone', { drop: 10, decay: 60 }), lay('Scuff', 'noise', { cut: 45, delay: 0.015, wave: 2, level: 65 })]],
  Creak: [[34, 0, 66, 10, 30, 45, 55, 0], [lay('Hinge', 'tone', { wave: 3, attack: 0.08, drop: -5, level: 60 }), lay('Grain', 'noise', { wave: 2, cut: 40, level: 60, attack: 0.05 })]],
  Click: [[70, 30, 6, 70, 10, 70, 0, 0], [lay('Tick', 'tone', { decay: 60, drop: 8 }), lay('Edge', 'noise', { cut: 85, decay: 20, level: 40 })]],
  Hurt: r => [[50, 10, 26, 40, 12, 60, 20, 0], [lay('Cry', 'voice', { wave: of(r, [0, 1, 3]), drop: 9, attack: 0.012, cut: 70 }), lay('Smack', 'noise', { cut: 45, decay: 22, level: 55 })]],
  Creature: r => [[of(r, [14, 22, 30]), 0, 58, 10, 50, 50, 55, 0], [lay('Throat', 'voice', { wave: of(r, [3, 4, 0]), rate: of(r, [0, 2, 3]), attack: 0.05, drop: 5, cut: 55 }), lay('Second throat', 'voice', { wave: 3, pitch: -7, attack: 0.08, level: 55, cut: 45 }), lay('Breath', 'noise', { cut: 40, attack: 0.1, level: 35 })]],
  Babble: r => [[of(r, [36, 46, 58]), 0, 56, 10, 0, 62, 10, 0], [lay('Voice', 'voice', { wave: 0, rate: of(r, [6, 7, 9]), cut: 70 })]],
  Teleport: [[52, 0, 50, 10, 0, 70, 55, 0], [lay('Rise', 'tone', { drop: -30, attack: 0.05 }), lay('Dust', 'shards', { pitch: 8, level: 60, delay: 0.15, decay: 130 }), lay('Air', 'noise', { drop: -20, attack: 0.2, cut: 55, level: 40 })], { fx: [eff('flanger', { rate: 0.6, fb: 0.7 }), eff('delay', { time: 1.5, fb: 0.45, mix: 0.35 })] }],
  Magic: r => { const c = of(r, CHORD), k = 69 + Math.floor(r.next() * 8), up = r.next() < 0.75; return [[50, 0, 50, 10, 0, 75, 0, 0], [syn('Bells', bell(), Array.from({ length: 8 }, (_, i) => { const j = up ? i : 7 - i; return nt(i * 0.6, k + c[j % 4]! + 12 * (j >> 2), 1, 0.5 + i * 0.05); })), lay('Glitter', 'shards', { pitch: 20, level: 40, delay: 0.1, decay: 160 })], { fx: [eff('chorus', {}), eff('reverb', { size: 2.2, mix: 0.4 })] }]; },
  'Power-up': r => { const c = of(r, CHORD), k = 60 + Math.floor(r.next() * 6), n = of(r, [6, 8, 9]); return [[50, 0, 50, 20, 0, 75, 0, 10], [syn('Run', chip({ duty: of(r, [0.125, 0.25, 0.5]) }), Array.from({ length: n }, (_, i) => nt(i * 0.6, k + c[i % 4]! + 12 * (i >> 2), i === n - 1 ? 3 : 0.6)))], { fx: [eff('delay', { time: 1, fb: 0.3, mix: 0.2 })] }]; },
  Alarm: r => { const k = 72 + Math.floor(r.next() * 8), by = of(r, [3, 4, 5, 7]); return [[50, 0, 50, 0, 10, 70, 0, 15], [syn('Horn', chip({ wave: of(r, [0, 2]), s: 1, d: 0.3 }), Array.from({ length: 6 }, (_, i) => nt(i * 2, k - (i % 2 ? by : 0), 1.8)))]]; },
  Door: [[20, 20, 44, 60, 40, 40, 30, 0], [lay('Latch', 'shards', { pitch: 10, decay: 12, level: 55 }), lay('Hinge', 'tone', { wave: 3, attack: 0.1, drop: -4, delay: 0.05, level: 38, decay: 70, cut: 40 }), lay('Thud', 'tone', { drop: 10, delay: 0.42, decay: 40, level: 95 }), lay('Rattle', 'noise', { wave: 2, delay: 0.42, decay: 45, level: 60 })]],
  Interface: r => { const k = 72 + Math.floor(r.next() * 8); return [[50, 0, 50, 20, 0, 75, 0, 0], [syn('Tone', of(r, [bell(), chip({ s: 0, d: 0.15 }), inst('fm', { ratio: 1, index: 1.5, d: 0.25, s: 0 }), inst('sub', { w1: 3, w2: 2, cut: 5000, d: 0.14, s: 0 })]), [nt(0, k, 0.8)], { beat: 0.08 }), lay('Tap', 'noise', { cut: 85, decay: 5, level: 25 })], { set: true, count: 5 }]; },
  Engine: r => [[of(r, [6, 12, 18]), 0, 50, 0, 40, 34, 40, 0], [lay('Motor', 'tone', { wave: 3, cut: 25 }), lay('Second', 'tone', { wave: 2, pitch: 7.05, level: 40, cut: 22 }), lay('Rumble', 'noise', { wave: 1, level: 70, cut: 25 })], { loop: 3, count: 1 }],
  Wind: r => [[30, 0, 50, 0, 10, 40, 85, 0], [lay('Gusts', 'noise', { cut: 42, curve: { vol: swell(r, 0.15), cut: swell(r, 0.2) } }), lay('Low wind', 'noise', { wave: 1, cut: 30, level: 65, curve: { vol: swell(r, 0.4) } }), lay('Whistle', 'noise', { cut: 66, level: 22, pitch: 5, curve: { vol: swell(r, 0) } })], { loop: 8, count: 1 }],
  Rain: r => [[70, 0, 50, 0, 0, 62, 0, 0], [lay('Shower', 'noise', { cut: 78, level: 40, curve: { vol: swell(r, 0.75) } }), lay('Drops', 'pops', { rate: 70, pitch: 22, cut: 75, level: 45 }), lay('Puddles', 'pops', { rate: 14, pitch: 2, cut: 55, level: 55 })], { loop: 6, count: 1 }],
  Fire: r => [[30, 0, 50, 0, 40, 45, 30, 0], [lay('Crackle', 'noise', { wave: 2, cut: 72, level: 95 }), lay('Flames', 'noise', { wave: 1, cut: 32, level: 75, curve: { vol: swell(r, 0.5) } }), lay('Hiss', 'noise', { cut: 58, level: 14, curve: { vol: swell(r, 0.4) } })], { loop: 6, count: 1 }],
  Water: r => [[40, 0, 50, 0, 0, 50, 40, 0], [lay('Bubbling', 'pops', { rate: 45, pitch: -4, cut: 50, level: 85 }), lay('Splashes', 'pops', { rate: 20, pitch: 12, cut: 65, level: 45 }), lay('Flow', 'noise', { cut: 46, level: 26, curve: { vol: swell(r, 0.6) } })], { loop: 6, count: 1 }],
};
/** What the variations of an interface set are for. */
export const ROLES = ['hover', 'select', 'confirm', 'cancel', 'error'] as const;
export const seconds = (p: Patch) => 0.05 + Math.pow(p.shape[2]! / 100, 1.7) * 3;
export const newLayer = (type: LayerType, name: string, id: string): Layer => ({ ...lay(name, type), id });

/** A new random patch of a kind; how far it strays is set by amount, 0..1. */
export function roll(kind: string, seed: number, amount = 1): Patch {
  const r = new Rng(seed * 977 + 3), made = KINDS[kind] ?? KINDS.Hit!, [shape, layers, more] = typeof made === 'function' ? made(new Rng(seed * 613 + 1)) : made, j = (v: number, d: number, a: number, b: number) => clamp(v + r.bi() * d * amount, a, b);
  return { kind, seed, spread: 35, count: 4, shape: shape.map((v, i) => (v === 0 && i > 3 ? 0 : Math.round(j(v, 13, 0, 100)))),
    layers: layers.map(l => ({ ...l, level: Math.round(j(l.level, 14, 5, 100)), pitch: Math.round(j(l.pitch, kind === 'Pickup' ? 0 : 3, -36, 36)), cut: Math.round(j(l.cut, 12, 0, 100)), decay: Math.round(j(l.decay, l.decay * 0.25, 10, 300)), drop: l.type === 'synth' ? 0 : Math.round(j(l.drop, 4, -36, 48)), ...(l.type === 'synth' ? { cut: l.cut, pitch: 0 } : l.pitch % 1 ? { pitch: l.pitch } : {}) })), ...more };
}
export const nudge = (p: Patch): Patch => { const r = new Rng(p.seed * 31 + 17), j = (v: number, d: number, b = 100) => Math.round(clamp(v + r.bi() * d, 0, b)); return { ...p, seed: p.seed + 1, shape: p.shape.map(v => (v ? j(v, 7) : 0)), layers: p.layers.map(l => ({ ...l, level: j(l.level, 7), cut: j(l.cut, 7) })) }; };
const part = (role: string, n: Note): Note[] => (role === 'hover' ? [{ ...n, k: n.k + 5, d: 0.3, v: 0.4 }] : role === 'select' ? [{ ...n }] : role === 'confirm' ? [{ ...n }, { ...n, t: 1, k: n.k + 7, d: 2 }] : role === 'cancel' ? [{ ...n }, { ...n, t: 1, k: n.k - 5, d: 1.4 }] : [{ ...n, k: n.k - 14, d: 0.9 }, { ...n, t: 1.4, k: n.k - 15, d: 1.6 }]);
/** Variation i of a patch: the same sound, performed a little differently. The first is the patch itself. */
export function vary(p: Patch, i: number): Patch {
  if (p.set) { const role = ROLES[i % ROLES.length]!; return { ...p, seed: p.seed + i, loud: (p.loud ?? -16) - (i ? 0 : 6), layers: p.layers.map(l => (l.type === 'synth' && l.run?.length ? { ...l, run: part(role, l.run[0]!) } : role === 'hover' || role === 'error' ? { ...l, level: l.level * 0.5 } : l)) }; }
  if (!i) return p; const r = new Rng(p.seed * 97 + i * 1013), a = p.spread / 100;
  return { ...p, seed: p.seed * 131 + i, shape: p.shape.map((v, k) => (!v || k === 7 ? v : clamp(v + r.bi() * a * (k === 0 ? 9 : k === 2 ? 11 : 20), 0, 100))), layers: p.layers.map(l => ({ ...l, level: clamp(l.level + r.bi() * a * 25, 0, 100), pitch: l.pitch + r.bi() * a * 2, delay: Math.max(0, l.delay * (1 + r.bi() * a * 0.8)) })) };
}

const NONE = new Map<string, Multi>();
/** A drawn curve at u, 0..1. */
export const at = (c: number[], u: number) => { const x = clamp(u, 0, 1) * (c.length - 1), i = Math.min(c.length - 2, Math.floor(x)), a = c[i] ?? 0.5; return a + ((c[i + 1] ?? a) - a) * (x - i); };
/** The notes of a synth layer, played by the song's own engine. */
function playRun(l: Layer, p: Patch, samples: Map<string, Sample>, multis: Map<string, Multi>, sr: number): Float32Array {
  if (!l.inst || !l.run?.length) return new Float32Array(256); const beat = clamp((l.beat ?? 0.1) * Math.pow(2, (p.shape[2]! - 50) / 50), 0.01, 1), move = l.pitch + (p.shape[0]! - 50) * 0.6, len = Math.max(...l.run.map(n => n.t + n.d)), s = newSong('');
  s.bpm = 15 / beat; const c = channel('', l.inst, '', 0.8, 'c'); c.fx = l.fx ?? []; s.channels = [c]; s.master = { ...s.master, vol: 1, fx: [] }; s.patterns = [pattern('', '', Math.ceil(len) + 1, { c: l.run.map(n => ({ ...n, k: n.k + move })) }, 'p')];
  const x = render(s, { samples, multis }, { mode: { kind: 'pattern', id: 'p' }, sr, tail: 5, quiet: true }), o = x.l; if (x.r) for (let i = 0; i < o.length; i++) o[i] = (o[i]! + x.r[i]!) * 0.5; let n = o.length; while (n > 256 && Math.abs(o[n - 1]!) < 3e-4) n--; return o.slice(0, Math.min(n, sr * 12));
}
/** How a painted layer is worked out: how much higher than it was painted, how much longer, and by which chances. */
export const paintOf = (l: Layer, p: Patch) => ({ f0: Math.pow(2, (l.pitch + (p.shape[0]! - 50) * 0.6) / 12), seed: p.seed, stretch: Math.pow(2, (p.shape[2]! - 50) / 50) * l.decay / 100 });
function painted(l: Layer, p: Patch, sr: number): Float32Array { if (!l.pic || typeof l.pic.px !== 'string') return new Float32Array(256); const { f0, ...o } = paintOf(l, p); const b = renderPaint(l.pic, f0, { ...o, sr }); let hi = 0; for (const x of b) hi = Math.max(hi, Math.abs(x)); const g = Math.min(4, 0.8 / Math.max(hi, 1e-6)); return b.map(x => x * g); } // a line alone is quiet, so that many fit into a picture; beside other layers it needs more
/** A sound from a file or another window: pictures that are damaged or too big are left out. */
export const safe = (p: Patch): Patch => (p.layers.some(l => l.pic) ? { ...p, layers: p.layers.map(l => { if (!l.pic) return l; const { pic: _, ...o } = l, pic = checked(l.pic); return pic ? { ...o, pic } : o; }) } : p);
/** The trimmed part of a sample at its pitch, forwards or backwards. */
function cutOut(l: Layer, bank: Map<string, Sample>, sr: number): Float32Array { const s = bank.get(l.sample ?? ''); if (!s) return new Float32Array(256); const st = Math.pow(2, l.pitch / 12) * s.sr / sr, A = l.from * s.l.length, B = Math.max(A + 2, l.to * s.l.length), o = new Float32Array(Math.min(sr * 12, Math.max(1, Math.floor((B - A) / st)))); for (let i = 0; i < o.length; i++) o[i] = read(s.l, l.back ? B - 1 - i * st : A + i * st) * Math.min(1, (o.length - i) / 200); return o; }
/** Bends, filters and shapes a recording by the layer's sliders and curves. */
function layOut(l: Layer, src: Float32Array, sr: number, bright: number): Float32Array {
  const { pitch, vol, cut } = l.curve ?? {}; let b = src; if (pitch) { const o = new Float32Array(Math.min(sr * 12, src.length * 4)); let x = 0, i = 0; for (; i < o.length && x < src.length; i++) { o[i] = read(src, x); x += Math.pow(2, (at(pitch, x / src.length) - 0.5) * 4); } b = o.slice(0, i); }
  const f = new Svf(), fc = 270 * Math.pow(2, clamp(l.cut * 0.6 + bright * 0.4, 0, 100) / 100 * 7.6), dull = l.cut < 100 || cut, o = new Float32Array(b.length), g = l.level / 100; for (let i = 0; i < b.length; i++) { const u = i / b.length; if (dull && (i & 31) === 0) f.set(fc * (cut ? Math.pow(2, (at(cut, u) - 0.5) * 6) : 1), 0, sr); o[i] = (dull ? f.run(b[i]!) : b[i]!) * g * (vol ? at(vol, u) * Math.min(1, (b.length - i) / 200) : 1) * Math.min(1, i / sr / Math.max(0.0005, l.attack)); } return o;
}
const VOWEL = [[730, 1090, 2440], [530, 1840, 2480], [290, 2250, 3010], [570, 840, 2410], [320, 870, 2240]] as const;
/** A throat and a mouth: a buzz through three moving resonances. With a rate it speaks in syllables. */
function speak(l: Layer, o: Float32Array, a0: number, n: number, sr: number, f0: number, drop: number, wob: number, bright: number, env: (t: number) => number, r: Rng, g: number, grit: number, long: number) {
  const f = [new Svf(), new Svf(), new Svf()], size = Math.pow(2, clamp(Math.log2(f0 * Math.pow(2, l.pitch / 12) / 160) * 0.35, -0.7, 0.9)), v0 = VOWEL[l.wave % 5]!, air = 0.02 + l.cut / 1400; let ph = 0, a: readonly number[] = v0, b: readonly number[] = l.rate ? v0 : VOWEL[(l.wave + 1 + Math.floor(r.next() * 4)) % 5]!, next = 0, from = 0, len = long, jump = 0, hold = 1, shake = 0;
  for (let i = 0; i < n && a0 + i < o.length; i++) {
    const t = i / sr, u = Math.min(1, t / long); if (l.rate && t >= next) { from = t; len = (0.7 + r.next() * 0.6) / l.rate; next = t + len; a = b; b = VOWEL[Math.floor(r.next() * 5)]!; jump = r.bi() * 3.5; hold = r.next() < 0.14 ? 0 : 0.6 + r.next() * 0.4; }
    const s = Math.min(1, (t - from) / len), mix = l.rate ? Math.min(1, s * 2.5) : u; if ((i & 63) === 0) { shake += (r.bi() - shake) * 0.1; f.forEach((x, j) => x.set((a[j]! + (b[j]! - a[j]!) * mix) * size * (l.curve?.cut ? Math.pow(2, (at(l.curve.cut, u) - 0.5) * 3) : 1), 0.86, sr)); }
    const st = l.pitch - drop * u + jump * (1 - s * 0.6) + (l.curve?.pitch ? (at(l.curve.pitch, u) - 0.5) * 48 : 0) + Math.sin(TAU * t * 5.5) * (0.2 + wob * 0.012) + shake * wob * 0.09, dt = Math.min(0.4, f0 * Math.pow(2, st / 12) / sr); ph += dt; ph -= Math.floor(ph);
    let x = saw(ph, dt) * (1 - ph * 0.3) + r.bi() * (air + grit / 300); if (grit > 20) x *= 1 + Math.sin(TAU * t * f0 * 0.27) * grit / 160; f[0]!.run(x); f[1]!.run(x); f[2]!.run(x); const y = f[0]!.band * 0.5 + f[1]!.band * (0.2 + bright / 300) + f[2]!.band * bright / 500 + f[0]!.low * 0.05;
    o[a0 + i]! += y * env(t) * g * (l.rate ? hold * Math.min(1, Math.sin(Math.PI * Math.min(1, s + 0.02)) * 1.8) : 1);
  }
}

export function renderSfx(p: Patch, bank: Map<string, Sample>, sr = 44100, only?: string, multis: Map<string, Multi> = NONE): Float32Array {
  const D = seconds(p), [pitch, drop, , punch, grit, bright, wob, crush] = p.shape as [number, number, number, number, number, number, number, number], f0 = 40 * Math.pow(2, pitch / 100 * 5);
  const loop = p.loop ?? 0, over = loop ? Math.min(loop / 3, 1.2) : 0, notes = new Map<Layer, Float32Array>(); // over: a loop runs on this much longer, to be blended into its start
  let end = 0; const live = p.layers.filter(l => l.on && (!only || l.id === only)), span = (l: Layer) => { if (l.type === 'synth') { let b = notes.get(l); if (!b) notes.set(l, (b = playRun(l, p, bank, multis, sr))); return b.length / sr; } if (l.type === 'paint') { let b = notes.get(l); if (!b) notes.set(l, (b = painted(l, p, sr))); return b.length / sr; } if (loop && l.type !== 'sample') return loop + over; const s = l.type === 'sample' ? bank.get(l.sample ?? '') : undefined; return s ? s.l.length / s.sr * Math.max(0.01, l.to - l.from) / Math.pow(2, l.pitch / 12) : D * l.decay / 100; }, bent = (l: Layer) => l.type === 'synth' || l.type === 'paint' || (l.type === 'sample' && (l.curve || loop)); // laid out as a finished recording first
  for (const l of p.layers) if (l.on && !(loop && bent(l))) end = Math.max(end, l.delay + l.attack + span(l));
  const N = loop ? Math.floor((loop + over) * sr) : Math.max(256, Math.min(sr * 10, Math.ceil((Math.max(end, ...live.filter(l => l.curve?.pitch && bent(l)).map(l => l.delay + span(l) * 2)) + 0.02) * sr))), o = new Float32Array(N), whole = loop ? Math.floor(loop * sr) : N, late: [Layer, Float32Array][] = [];
  live.forEach(l0 => {
    if (bent(l0)) { late.push([l0, layOut(l0, l0.type === 'synth' || l0.type === 'paint' ? (span(l0), notes.get(l0)!) : cutOut(l0, bank, sr), sr, bright)]); return; } const l = loop ? { ...l0, attack: 0, delay: 0 } : l0, cv = l.curve, vc = cv?.vol, pc = cv?.pitch, cc = cv?.cut;
    const r = new Rng(p.seed * 31 + (p.layers.indexOf(l0) + 1) * 7001), d = span(l), a0 = Math.floor(l.delay * sr), n = Math.min(N - a0, Math.floor((l.attack + d) * sr)), g = l.level / 100, noisy = l.type === 'noise' || l.wave === 2 && l.type !== 'tone';
    const f = new Svf(), hp = new Svf(), fc = 90 * Math.pow(2, clamp(l.cut * 0.6 + bright * 0.4, 0, 100) / 100 * 7.6), k = 4 + punch / 22, dropAll = l.drop + (l.type === 'tone' && l.drop >= 0 ? drop / 100 * 22 : 0); let ph = r.next() * (l.type === 'tone' ? 0 : 1), low = 0, crack = 0, was = 0, wph = r.next(), drift = 0;
    const amp = noisy ? 0.35 + grit / 130 : 1;
    const env = (t: number) => (vc ? at(vc, loop ? (t / loop) % 1 : t / (l.attack + d)) * Math.min(1, t * 400 + (loop ? 1 : 0), loop ? 1 : (l.attack + d - t) * 200) : loop ? 1 : old(t)), old = (t: number) => (t < l.attack ? Math.sin(t / l.attack * Math.PI / 2) : Math.exp(-k * (t - l.attack) / d)) * (1 + punch / 70 * Math.exp(-t * 90)) * Math.min(1, (l.attack + d - t) * 200);
    if (l.type === 'sample') {
      const s = bank.get(l.sample ?? ''); if (!s) return; const st = Math.pow(2, l.pitch / 12) * s.sr / sr, A = l.from * s.l.length, B = l.to * s.l.length; f.set(fc * 3, 0, sr);
      for (let i = 0; i < N - a0; i++) { const q = i * st; if (q >= B - A) break; const x = read(s.l, l.back ? B - 1 - q : A + q), e = Math.min(1, i / sr / Math.max(0.001, l.attack), (B - A - q) / st / 200); const y = f.run(x); o[a0 + i]! += (l.cut >= 100 ? x : y) * e * g; }
      return;
    }
    if (l.type === 'pops' || l.type === 'shards') {
      const sh = l.type === 'shards', c = l.rate || loop ? Math.max(1, Math.round((l.rate || (sh ? 8 : 12)) * d)) : sh ? 9 + Math.floor(r.next() * 8) : 4 + Math.floor(r.next() * 6 + grit / 16);
      for (let j = 0; j < c; j++) {
        const when = l.rate || loop ? r.next() * d : (sh ? Math.pow(r.next(), 2.4) * 0.6 : r.next() * 0.7) * d + (sh ? 0 : l.attack), bend = pc ? Math.pow(2, (at(pc, when / d) - 0.5) * 4) : 1, big = 0.25 + r.next() * 0.75, base = (sh ? f0 * Math.pow(2, 1 + r.next() * 2.6 + l.pitch / 12) : (280 + r.next() * 1300) * Math.pow(2, (pitch - 26) / 40 + l.pitch / 12)) * bend, len = sh ? d * (0.12 + r.next() * 0.55) : 0.025 + r.next() * 0.05, i0 = a0 + Math.floor(when * sr), m = Math.min(N - i0, Math.floor(len * sr * 1.6)); if (base > sr * 0.45) continue;
        const pr = r.next(), b2 = Math.min(sr * 0.45, base * (2.1 + pr * 0.9)); f.set(fc * 4 * (cc ? Math.pow(2, (at(cc, when / d) - 0.5) * 6) : 1), 0, sr); f.reset(); const loudness = vc ? at(vc, loop ? (when / loop) % 1 : when / d) : 1;
        for (let i = 0; i < m; i++) { const t = i / sr, e = Math.exp(-4.6 * t / len) * Math.min(1, t * (sh ? 4000 : 500), (m - i) / 60); const x = sh ? Math.sin(TAU * base * t + pr * 6) * 0.7 + Math.sin(TAU * b2 * t) * 0.3 * Math.exp(-t * 30) : Math.sin(TAU * base * t * (1 + t * (l.wave ? -4 : 11))); o[i0 + i]! += f.run(x) * e * big * g * (sh ? 0.34 : 0.5) * loudness; }
      }
      return;
    }
    if (l.type === 'voice') { speak(l, o, a0, n, sr, f0, dropAll, wob, bright, env, r, g, grit, loop ? loop + over : l.attack + d); return; }
    hp.set(f0 * 0.5, 0, sr);
    for (let i = 0; i < n; i++) {
      const t = i / sr, u = Math.min(1, t / (l.attack + d)), e = env(t);
      if ((i & 63) === 0) drift += (r.bi() - drift) * 0.08;
      wph += (6 + wob * 0.16) / sr; const wv = wob ? Math.sin(TAU * wph) * 0.6 + drift * 1.4 : 0;
      const du = loop ? (t / loop) % 1 : u, open = cc ? Math.pow(2, (at(cc, du) - 0.5) * 6) : 1, st = l.pitch + (pc ? (at(pc, du) - 0.5) * 48 : 0) - (loop ? 0 : dropAll) * (dropAll > 0 ? 1 - Math.exp(-3.4 * u * (1 + punch / 60)) : u) + wv * wob * 0.05;
      let x: number;
      if (l.type === 'tone') {
        const dt = Math.min(0.45, f0 * Math.pow(2, st / 12) / sr); ph += dt; ph -= Math.floor(ph); if ((i & 31) === 0) f.set(Math.max(fc * 2, f0 * 2) * open, 0.1, sr);
        if (cc && l.wave < 2 && (i & 31) === 0) hp.set(Math.max(fc * 2, f0 * 2) * open, 0.1, sr); x = l.wave === 0 ? Math.sin(TAU * ph) : l.wave === 1 ? tri(ph) : l.wave === 2 ? pulse(ph, dt, 0.35) * 0.6 : saw(ph, dt) * 0.6; if (l.wave > 1) x = f.run(x); else if (cc) x = hp.run(x);
        if (grit > 2) x = Math.tanh(x * (1 + grit / 22)) * (1 - grit / 260);
      } else {
        const w = r.bi(); if (l.wave === 1) { low += (w - low) * 0.03; x = low * 5; }
        else if (l.wave === 2) { if (r.next() < (0.0008 + grit * 0.00004) * (1.4 - u)) crack = (r.next() < 0.5 ? -1 : 1) * (0.4 + r.next()); crack *= 0.965; x = crack * (0.6 + 0.7 * w) * 1.5; } else x = w * 0.8;
        if ((i & 31) === 0) f.set(clamp(fc * Math.pow(2, (st - l.pitch) / 12 + l.pitch / 24 + (l.name === 'Air' ? 1.6 * Math.sin(Math.PI * u) - 0.8 : 0)) * open, 60, sr * 0.45), 0.15 + wob / 220, sr); x = f.run(x); x = (x + (x - was) * 0.2) * 1.25; was = x;
      }
      o[a0 + i]! += x * e * g * amp * 0.8;
    }
  });
  if (loop) { const m = N - whole; for (let i = 0; i < m; i++) { const u = i / m; o[i] = o[i]! * Math.sin(u * Math.PI / 2) + o[whole + i]! * Math.cos(u * Math.PI / 2); } o.fill(0, whole); }
  for (const [l, b] of late) { const a0 = Math.floor(l.delay * sr); if (!loop) { for (let i = 0; i < b.length && a0 + i < N; i++) o[a0 + i]! += b[i]!; } else if (l.type === 'sample') { const k = b.length; for (let i = 0; i < whole; i++) o[i]! += b[i % k]! * Math.min(1, (whole - i) / 400, i / 400 + 0.02); } else for (let i = 0; i < b.length; i++) o[(a0 + i) % whole]! += b[i]!; } // what rings past the end of a loop is heard at its start
  if (crush > 3) { const q = Math.pow(2, 9 - crush / 14), hold = 1 + Math.floor(crush / 9); for (let i = 0; i < N; i++) o[i] = i % hold ? o[i - 1]! : Math.round(o[i]! * q) / q; }
  return loop ? o.slice(0, whole) : o;
}
/** The finished sound: layers mixed, gently saturated, peaks at -1 dB, silence cut from the end. */
export function finish(p: Patch, bank: Map<string, Sample>, sr = 44100, multis: Map<string, Multi> = NONE): Sample {
  const o = renderSfx(p, bank, sr, undefined, multis); let hi = 0; for (const x of o) hi = Math.max(hi, Math.abs(x)); if (hi < 1e-5) return { sr, l: o.slice(0, 256) };
  for (let i = 0; i < o.length; i++) o[i] = Math.tanh(o[i]! / hi * 1.4) / Math.tanh(1.4) * 0.891; if (p.loop) return { sr, l: o }; let n = o.length; while (n > 512 && Math.abs(o[n - 1]!) < 0.0012) n--; n = Math.min(o.length, n + 200);
  const l = o.slice(0, n), f = Math.min(200, n); for (let i = 0; i < f; i++) l[n - 1 - i]! *= i / f; return { sr, l };
}
