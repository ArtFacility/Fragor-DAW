// Starting points for the three styles: a set of channels, a tempo and a scale. No notes; those are the user's.
import { COLORS, channel, fx, newSong } from '../../engine/song.ts';
import type { Instrument, Song } from '../../engine/types.ts';
import { PRESETS } from './presets.ts';

const preset = (n: string) => PRESETS.flatMap(g => g.items).find(i => i.name === n)!.inst;
type Row = [name: string, preset: string, vol?: number, pan?: number, gm?: number]; // gm: the recorded instrument to use when the library has it
export const STYLES: Record<string, { bpm: number; scale: string; key: number; reverb: number; rows: Row[] }> = {
  Chiptune: { bpm: 140, scale: 'minor', key: 9, reverb: 0.8, rows: [['Kick', 'Chip kick'], ['Noise', 'Chip noise', 0.6], ['Bass', 'Triangle bass'], ['Lead', 'Square lead', 0.7, -0.15], ['Harmony', 'Thin lead', 0.6, 0.25], ['Arpeggio', 'Minor arpeggio', 0.5, -0.3]] },
  Electronic: { bpm: 124, scale: 'minor', key: 5, reverb: 1.8, rows: [['Kick', 'Hard kick', 0.9], ['Clap', 'Clap', 0.7], ['Hat', 'Closed hat', 0.55, 0.15], ['Open hat', 'Open hat', 0.45, -0.15], ['Bass', 'Reese'], ['Stab', 'Stab', 0.7], ['Lead', 'Wide saws', 0.6], ['Pad', 'Warm pad', 0.6]] },
  Orchestral: { bpm: 96, scale: 'harmonic minor', key: 2, reverb: 3.2, rows: [['Piano', 'Electric piano', 0.9, -0.1, 0], ['Violins', 'Synth strings', 0.7, -0.35, 48], ['Cellos', 'Synth strings', 0.7, 0.35, 42], ['Pizzicato', 'Pluck', 0.8, -0.2, 45], ['Horns', 'Synth brass', 0.7, 0.2, 60], ['Clarinet', 'Soft square', 0.7, 0.1, 71], ['Bassoon', 'Round bass', 0.7, 0.2, 70], ['Celesta', 'Music box', 0.7, -0.25, 8], ['Timpani', 'Timpani', 0.8, 0, 47]] },
};
export function styleSong(style: string, name: string, project: string, recorded: (prog: number) => Instrument | undefined): Song {
  const s = newSong(name, project), y = STYLES[style]; if (!y) return s;
  return { ...s, bpm: y.bpm, scale: y.scale, key: y.key, channels: y.rows.map(([n, p, vol = 0.8, pan = 0, gm], i) => ({ ...channel(n, structuredClone((gm !== undefined && recorded(gm)) || preset(p)), COLORS[i % COLORS.length]!, vol), pan, ...(/hat/i.test(n) ? { cut: 1 } : {}) })), tracks: s.tracks.map(t => (style === 'Orchestral' ? { ...t, sends: [0.35, 0] } : t)), sends: s.sends.map((b, i) => (i ? b : { ...b, fx: [fx('reverb', { mix: 1, size: y.reverb, kind: style === 'Orchestral' ? 2 : style === 'Electronic' ? 3 : 1 })] })) };
}
