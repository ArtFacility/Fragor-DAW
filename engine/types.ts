// The song format. Times and lengths are in steps (a sixteenth note); a note may start between steps.
export type Params = Record<string, number>;
export interface Note { t: number; d: number; k: number; v: number; s?: boolean; id?: string } // s: slide the sounding note to k. id: its own within the pattern, so that several people can edit it
export type InstType = 'chip' | 'sub' | 'fm' | 'drum' | 'sample' | 'multi';
/** sample: a sample id (type sample) or a SoundFont preset id (type multi). */
export interface Instrument { type: InstType; p: Params; soft?: Params; sample?: string; label?: string; gain?: number; cuts?: number[]; more?: InstLayer[] } // p: the knobs of the hardest note. soft: those that stand elsewhere for the softest one; the notes between blend. more: synths that sound along with it, from the instrument maker. gain: evens out the ready-made sounds. cuts: where a sample is cut, 0..1; from C4 up each key plays one slice
/** A synth under or over the first sound of an instrument. tune is in semitones. It never plays a recording, so a song's sounds are all found on its channels. */
export interface InstLayer { inst: Instrument; vol: number; pan: number; tune: number; off?: boolean }
export type FxType = 'eq' | 'filter' | 'comp' | 'limit' | 'dist' | 'crush' | 'chorus' | 'delay' | 'reverb' | 'ring' | 'flanger' | 'phaser' | 'duck';
export interface Fx { id: string; type: FxType; on: boolean; p: Params; src?: string } // src: the channel whose notes make a ducker dip
export interface Channel { id: string; name: string; color: string; inst: Instrument; vol: number; pan: number; mute: boolean; solo: boolean; fx: Fx[]; from?: string; cut?: number } // from: the saved instrument it was made with. The channel keeps its own copy of the sound. cut: channels with the same number cut each other off
export interface Pattern { id: string; name: string; color: string; len: number; notes: Record<string, Note[]> }
export interface Clip { id: string; p: string; t: number; l: number; o: number; k?: number; v?: number; mute?: boolean } // k: transposed by, v: volume, both for this clip only
export interface Track { id: string; name: string; color: string; vol: number; pan: number; mute: boolean; solo: boolean; fx: Fx[]; sends: number[]; clips: Clip[] }
export interface Point { x: number; y: number; c: number; id?: string } // x in steps from the clip's start, y 0..1, c curve -1..1 to the next point
export interface AutoClip { id: string; target: string; t: number; l: number; pts: Point[] }
export interface Section { id: string; name: string; t: number; l: number }
/** A reaction somebody pinned to a place in the song, with a few words if they liked. */
export interface Mark { id: string; t: number; e: string; by: string; text?: string }
export interface Bus { name: string; vol: number; fx: Fx[] }
export interface Song {
  version: 1; name: string; project: string; bpm: number; swing: number; key: number; scale: string;
  channels: Channel[]; patterns: Pattern[]; tracks: Track[]; autos: AutoClip[]; sections: Section[]; sends: Bus[]; master: Bus; pads?: string[]; marks?: Mark[]; // pads: the sounds on the number keys of the game preview
}
/** Mono or stereo audio held in memory. */
export interface Sample { sr: number; l: Float32Array; r?: Float32Array }
/** One SoundFont preset, unpacked into the zones it plays. Loop points are sample frames; times are seconds. */
export interface Zone {
  kl: number; kh: number; vl: number; vh: number; root: number; tune: number; scale: number; gain: number; pan: number;
  s: number; ls: number; le: number; loop: 0 | 1 | 3; a: number; h: number; d: number; su: number; r: number; cut: number; res: number;
  /** The modulation envelope (delay, attack, hold, decay, sustain level) and how many semitones it bends pitch and filter; then vibrato. */
  m?: { d: number; a: number; h: number; dc: number; s: number; pitch: number; cut: number }; v?: { depth: number; hz: number; d: number };
}
export interface Multi { name: string; samples: Sample[]; zones: Zone[] }
/** with: patterns that sound along, repeated to fill the first. Only for one's own playing. */
export type PlayMode = { kind: 'pattern'; id: string; with?: string[]; quiet?: true } | { kind: 'range'; from: number; to: number };
