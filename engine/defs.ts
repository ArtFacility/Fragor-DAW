import type { FxType, InstType, Params } from './types.ts';

/** One knob: its range in real units, and how it travels. log: equal turns multiply; opts: named choices. */
export interface Def { k: string; name: string; min: number; max: number; def: number; log?: boolean; unit?: string; opts?: string[] }
const n = (k: string, name: string, min: number, max: number, def: number, unit = '', log = false): Def => ({ k, name, min, max, def, unit, log });
const o = (k: string, name: string, opts: string[], def = 0): Def => ({ k, name, min: 0, max: opts.length - 1, def, opts });
const adsr = (a: number, d: number, s: number, r: number): Def[] => [
  n('a', 'Attack', 0.001, 4, a, 's', true), n('d', 'Decay', 0.005, 6, d, 's', true), n('s', 'Sustain', 0, 1, s), n('r', 'Release', 0.005, 6, r, 's', true)];

export const INST: Record<InstType, { name: string; about: string; defs: Def[] }> = {
  chip: { name: 'Chip synth', about: 'Pulse, triangle, saw and noise, as in old consoles', defs: [
    o('wave', 'Wave', ['Pulse', 'Triangle', 'Saw', 'Noise']), n('duty', 'Pulse width', 0.05, 0.5, 0.25), n('pwm', 'Width motion', 0, 1, 0),
    o('arp', 'Arpeggio', ['Off', 'Major', 'Minor', 'Octave', 'Seventh', 'Fifth']), n('rate', 'Arpeggio speed', 4, 60, 24, 'Hz', true),
    n('vib', 'Vibrato', 0, 1, 0), n('vrate', 'Vibrato speed', 1, 12, 5.5, 'Hz'), n('sweep', 'Pitch sweep', -24, 24, 0, 'st'), n('swt', 'Sweep time', 0.01, 1, 0.1, 's', true), ...adsr(0.002, 0.15, 0.6, 0.05)] },
  sub: { name: 'Analog synth', about: 'Two oscillators through a filter: basses, leads, pads', defs: [
    o('w1', 'Wave 1', ['Saw', 'Square', 'Triangle', 'Sine']), o('w2', 'Wave 2', ['Saw', 'Square', 'Triangle', 'Sine']), n('oct', 'Octave 2', -2, 2, 0, 'oct'), n('det', 'Detune', 0, 50, 9, 'ct'),
    n('mix', 'Balance', 0, 1, 0.5), n('noise', 'Noise', 0, 1, 0), n('wide', 'Width', 0, 1, 0.3), n('glide', 'Glide', 0, 0.5, 0, 's'),
    n('cut', 'Cutoff', 40, 18000, 3000, 'Hz', true), n('res', 'Resonance', 0, 0.97, 0.2), n('env', 'Filter envelope', -5, 7, 2, 'oct'), n('fd', 'Filter decay', 0.01, 4, 0.3, 's', true), n('track', 'Key follow', 0, 1, 0.3), o('uni', 'Layers', ['Three', 'Five', 'Seven']), ...adsr(0.004, 0.4, 0.7, 0.15)] },
  fm: { name: 'FM synth', about: 'Bells, electric pianos, glassy and metallic tones', defs: [
    n('ratio', 'Ratio', 0.25, 12, 2), n('index', 'Bite', 0, 12, 3), n('id', 'Bite decay', 0.01, 4, 0.5, 's', true), n('ik', 'Bite left over', 0, 1, 0.15), n('fb', 'Feedback', 0, 1, 0), n('fine', 'Shimmer', 0, 20, 3, 'ct'), ...adsr(0.002, 1.2, 0, 0.4)] },
  drum: { name: 'Drum synth', about: 'Kicks, snares, hats, claps and toms without samples', defs: [
    o('kind', 'Kind', ['Kick', 'Snare', 'Hat', 'Clap', 'Tom']), n('tune', 'Tune', -24, 24, 0, 'st'), n('decay', 'Decay', 0.02, 2, 0.3, 's', true), n('punch', 'Punch', 0, 1, 0.5), n('tone', 'Tone', 0, 1, 0.5), n('drive', 'Drive', 0, 1, 0.1)] },
  sample: { name: 'Sampler', about: 'One recording, played across the keys', defs: [
    n('root', 'Root key', 24, 96, 60, 'key'), n('tune', 'Tune', -12, 12, 0, 'st'), n('start', 'Start', 0, 0.99, 0), n('end', 'End', 0.01, 1, 1), o('loop', 'Play', ['To the end', 'While held', 'Loop']), o('rev', 'Direction', ['Forward', 'Backward']),
    n('cut', 'Cutoff', 100, 20000, 20000, 'Hz', true), ...adsr(0.001, 1, 1, 0.05)] },
  multi: { name: 'SoundFont', about: 'Recorded instruments: piano, strings, brass and more', defs: [
    n('cut', 'Brightness', 200, 20000, 20000, 'Hz', true), n('a', 'Softer attack', 0, 2, 0, 's'), n('r', 'Longer release', 0, 4, 0, 's'), n('vib', 'Vibrato', 0, 1, 0), n('tune', 'Tune', -12, 12, 0, 'st')] },
};

export const FX: Record<FxType, { name: string; defs: Def[] }> = {
  eq: { name: 'EQ', defs: [n('low', 'Low', -18, 18, 0, 'dB'), n('mid', 'Mid', -18, 18, 0, 'dB'), n('freq', 'Mid frequency', 150, 8000, 1000, 'Hz', true), n('high', 'High', -18, 18, 0, 'dB'), n('cut', 'Low cut', 20, 1000, 20, 'Hz', true)] },
  filter: { name: 'Filter', defs: [o('type', 'Type', ['Low-pass', 'High-pass', 'Band-pass']), n('cut', 'Cutoff', 30, 20000, 1800, 'Hz', true), n('res', 'Resonance', 0, 0.97, 0.3), n('lfo', 'Motion', 0, 4, 0, 'oct'), n('rate', 'Motion length', 1, 64, 16, 'steps')] },
  comp: { name: 'Compressor', defs: [n('thr', 'Threshold', -48, 0, -18, 'dB'), n('ratio', 'Ratio', 1, 20, 3, ':1', true), n('atk', 'Attack', 0.0005, 0.2, 0.01, 's', true), n('rel', 'Release', 0.02, 1, 0.15, 's', true), n('gain', 'Gain', 0, 24, 3, 'dB')] },
  limit: { name: 'Limiter', defs: [n('gain', 'Gain', 0, 18, 0, 'dB'), n('ceil', 'Ceiling', -12, 0, -0.5, 'dB'), n('rel', 'Release', 0.02, 0.6, 0.12, 's', true)] },
  dist: { name: 'Distortion', defs: [n('drive', 'Drive', 0, 1, 0.35), n('tone', 'Tone', 300, 18000, 7000, 'Hz', true), n('mix', 'Mix', 0, 1, 1), n('out', 'Level', -24, 6, -4, 'dB')] },
  crush: { name: 'Bitcrush', defs: [n('bits', 'Bits', 2, 16, 8), n('rate', 'Sample rate', 800, 44100, 11000, 'Hz', true), n('mix', 'Mix', 0, 1, 1)] },
  chorus: { name: 'Chorus', defs: [n('rate', 'Speed', 0.05, 6, 0.6, 'Hz', true), n('depth', 'Depth', 0, 1, 0.4), n('mix', 'Mix', 0, 1, 0.5)] },
  flanger: { name: 'Flanger', defs: [n('rate', 'Speed', 0.03, 6, 0.25, 'Hz', true), n('depth', 'Depth', 0, 1, 0.7), n('fb', 'Feedback', -0.95, 0.95, 0.6), n('mix', 'Mix', 0, 1, 0.5)] },
  phaser: { name: 'Phaser', defs: [n('rate', 'Speed', 0.03, 8, 0.4, 'Hz', true), n('depth', 'Depth', 0, 1, 0.7), n('fb', 'Feedback', 0, 0.92, 0.4), n('mix', 'Mix', 0, 1, 0.5)] },
  ring: { name: 'Ring modulator', defs: [n('freq', 'Frequency', 5, 5000, 220, 'Hz', true), n('move', 'Motion', 0, 1, 0), n('mix', 'Mix', 0, 1, 0.6)] },
  delay: { name: 'Delay', defs: [n('time', 'Time', 0.5, 16, 3, 'steps'), n('fb', 'Repeats', 0, 0.95, 0.4), n('tone', 'Tone', 400, 18000, 5000, 'Hz', true), n('ping', 'Ping-pong', 0, 1, 0.5), n('mix', 'Mix', 0, 1, 0.3)] },
  reverb: { name: 'Reverb', defs: [n('size', 'Length', 0.2, 12, 2, 's', true), n('damp', 'Damping', 0, 1, 0.4), n('pre', 'Pre-delay', 0, 0.2, 0.01, 's'), n('cut', 'Low cut', 20, 1000, 150, 'Hz', true), n('mix', 'Mix', 0, 1, 0.3), o('kind', 'Kind', ['Classic', 'Room', 'Hall', 'Plate'])] },
  duck: { name: 'Ducking', defs: [n('amt', 'Depth', 0, 1, 0.7), n('time', 'Comes back in', 0.5, 16, 3, 'steps'), n('curve', 'Shape', 0, 1, 0.5)] },
};

export const defaults = (d: Def[]): Params => Object.fromEntries(d.map(x => [x.k, x.def]));
export const toUnit = (d: Def, v: number) => Math.min(1, Math.max(0, d.log ? Math.log(v / d.min) / Math.log(d.max / d.min) : (v - d.min) / (d.max - d.min)));
export const fromUnit = (d: Def, u: number) => {
  const v = d.log ? d.min * Math.pow(d.max / d.min, u) : d.min + u * (d.max - d.min);
  return d.opts || d.unit === 'oct' && d.k === 'oct' || d.unit === 'key' ? Math.round(v) : v;
};
/** Whether a knob can stand between two places. Choices, whole octaves and keys can't. */
export const blends = (d: Def) => !d.opts && d.k !== 'oct' && d.unit !== 'key';
/** A knob for a note of strength v, 0..1, between its place for the softest and for the hardest, evenly along its own travel. */
export const between = (d: Def, soft: number, hard: number, v: number) => (v >= 1 || soft === hard ? hard : v <= 0 ? soft : fromUnit(d, toUnit(d, soft) + (toUnit(d, hard) - toUnit(d, soft)) * v));
const VOL: Def = n('vol', 'Volume', 0, 1.25, 0.8), PAN: Def = n('pan', 'Pan', -1, 1, 0);

/** The knob an automation target names: ch/<id>/vol, ch/<id>/p/<param>, tr/<id>/fx/<fx id>/<param>, send/<n>/vol, master/vol... */
export function defOf(target: string, typeOf: (kind: string, id: string, fx?: string) => string | undefined): Def | undefined {
  const a = target.split('/');
  if (a[0] === 'master') a.splice(1, 0, '');
  const k = a[2];
  if (k === 'vol') return VOL;
  if (k === 'pan') return PAN;
  if (k === 'p') return INST[typeOf(a[0]!, a[1]!) as InstType]?.defs.find(d => d.k === a[3]);
  if (k === 'fx') return FX[typeOf(a[0]!, a[1]!, a[3]) as FxType]?.defs.find(d => d.k === a[4]);
  return undefined;
}
