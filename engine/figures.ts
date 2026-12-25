// Ready figures: beats, basslines, chords and melodies per style, written as scale steps so they land in the song's key and on its chords.
import { triad, voice, type Chord } from './hints.ts';
import type { Note } from './types.ts';

export type Part = 'drums' | 'bass' | 'chords' | 'lead';
export type Lane = 'kick' | 'snare' | 'hat' | 'open' | 'tom';
export interface Figure { style: string; name: string; part: Part; about: string; lanes?: Partial<Record<Lane, string>>; line?: string; bars: number }
/** What a figure is set on. chord: what already sounds in a bar, if anything does. */
export interface Setting { key: number; scale: number[]; len: number; chord?: (bar: number) => Chord | null }

const D = (style: string, name: string, about: string, lanes: Partial<Record<Lane, string>>): Figure => ({ style, name, about, part: 'drums', lanes, bars: Math.max(...Object.values(lanes).map(l => l.replace(/ /g, '').length)) / 16 });
// A line is "step:length:tone" for each note, bars split by /. Tones are steps of the scale above the bar's chord root (0 root, 2 third, 4 fifth, 7 octave); a chord line has only step:length. ! is louder, ~ softer.
const L = (part: Part) => (style: string, name: string, about: string, line: string): Figure => ({ style, name, about, part, line, bars: line.split('/').length }), B = L('bass'), C = L('chords'), M = L('lead');
export const FIGURES: Figure[] = [
  D('Chiptune', 'Running beat', 'Kick and snare in turn, noise in between', { kick: 'X...x...X.x.x...', snare: '....X.......X...', hat: 'x.o.x.o.x.o.x.oo' }), D('Chiptune', 'Boss beat', 'Fast and pushing', { kick: 'X..xx..xX..xx.x.', snare: '....X..o....X.oo', hat: 'xoxoxoxoxoxoxoxo' }), D('Chiptune', 'Stroll', 'Light, for towns and menus', { kick: 'X.......x.x.....', snare: '....o.......x...', hat: '..x...x...x...x.' }),
  D('Electronic', 'Four on the floor', 'A kick on every beat, open hats between', { kick: 'X...X...X...X...', snare: '....X.......X...', hat: 'o.x.o.x.o.x.o.xo', open: '..x...x...x...x.' }), D('Electronic', 'Broken beat', 'Off the grid, with ghost hits', { kick: 'X.....x...X.....X.....x..x......', snare: '....X..o.o..X.......X..o....X..o', hat: 'x.x.x.x.x.x.x.xxx.x.x.x.x.x.xxxx' }), D('Electronic', 'Half time', 'Heavy and slow over a fast tempo', { kick: 'X.......o.x.....', snare: '........X.......', hat: 'x.x.x.xxx.x.xxx.' }),
  D('Orchestral', 'March', 'Timpani and a dry snare', { kick: 'X.......x.......', snare: 'X..ox.x.X..ox.xx', tom: 'X.......x...x...' }), D('Orchestral', 'Sneaking', 'A few soft hits', { tom: 'x.......o.....o.', hat: '....o.......o...', snare: '...............o' }), D('Orchestral', 'Battle drums', 'Low and rolling', { kick: 'X..x..x.X..x..x.', tom: 'X..o..x.X..o.xxx', snare: '....x.......X...' }),
  B('Chiptune', 'Octave bounce', 'Root and octave in turn', '0:2:0! 2:2:7 4:2:0 6:2:7 8:2:0! 10:2:7 12:2:0 14:2:7'), B('Chiptune', 'Walking', 'Climbs through the chord', '0:4:0! 4:4:2 8:4:4 12:2:5 14:2:4'), B('Chiptune', 'Gallop', 'Long, short, short', '0:2:0! 2:1:0 3:1:0 4:2:0 6:1:0 7:1:0 8:2:4! 10:1:4 11:1:4 12:2:0 14:1:0 15:1:0'),
  B('Electronic', 'Off the beat', 'Leaves the kick alone', '2:2:0 6:2:0 10:2:0 14:2:0!'), B('Electronic', 'Rolling', 'Three notes after each kick', '1:1:0~ 2:1:0 3:1:0 5:1:0~ 6:1:0 7:1:0 9:1:0~ 10:1:0 11:1:0 13:1:0~ 14:1:4 15:1:7'), B('Electronic', 'Long and low', 'One note, then a push', '0:11:0! 11:1:0~ 12:2:7 14:2:4'),
  B('Orchestral', 'Tiptoe', 'Plucked, root and fifth', '0:2:0! 4:2:4 8:2:0 12:2:4'), B('Orchestral', 'Pedal', 'Holds the root under it all', '0:16:0'), B('Orchestral', 'Driving', 'Repeated eighths', '0:2:0! 2:2:0~ 4:2:0 6:2:0~ 8:2:0! 10:2:0~ 12:2:4 14:2:2~'),
  C('Chiptune', 'Offbeat stabs', 'Short chords between the beats', '2:1 6:1 10:1 14:1'), C('Chiptune', 'Bright halves', 'Two chords a bar', '0:6! 8:6'), C('Electronic', 'House chords', 'Pushed ahead of the beat', '0:2! 3:2 6:3 10:2 13:2~'), C('Electronic', 'Wide pad', 'One long chord a bar', '0:16'), C('Electronic', 'Pumping', 'Every offbeat, held', '2:2 6:2 10:2 14:2'), C('Orchestral', 'Slow strings', 'One chord a bar, held', '0:16'), C('Orchestral', 'Plucked waltz feel', 'Two soft answers to the bass', '4:2 6:2~ 12:2 14:2~'), C('Orchestral', 'Pulse', 'Repeated, growing', '0:2~ 2:2~ 4:2~ 6:2 8:2 10:2 12:2! 14:2!'),
  M('Chiptune', 'Arpeggio', 'The chord, note by note', '0:1:0! 1:1:2 2:1:4 3:1:7 4:1:0 5:1:2 6:1:4 7:1:7 8:1:0! 9:1:2 10:1:4 11:1:7 12:1:0 13:1:2 14:1:4 15:1:7'), M('Chiptune', 'Hero tune', 'Climbs, then answers itself', '0:3:0! 3:1:2 4:4:4 8:2:3 10:2:2 12:4:1/0:3:2! 3:1:4 4:4:7 8:2:5 10:2:4 12:4:2'), M('Electronic', 'Three against four', 'A hook that turns over the beat', '0:3:7! 3:3:4 6:2:2 8:3:7 11:3:4 14:2:0'), M('Electronic', 'Sparse', 'A few notes and room', '0:3:4! 6:2:2 8:6:0/2:2:4 4:4:7! 12:4:5'), M('Orchestral', 'Sigh', 'Leans in and lets go', '0:6:4! 6:2:3 8:8:2/0:6:3 6:2:2 8:8:0'), M('Orchestral', 'Curious', 'Quick steps with gaps', '0:1:0! 2:1:2 4:1:4 6:2:3 8:1:2 10:1:4 12:3:7~'), M('Orchestral', 'Harp run', 'Up through two octaves', '0:2:0 2:2:2 4:2:4 6:2:7 8:2:9 10:2:7 12:2:4 14:2:2'),
];
const ROADS: Record<string, [number[], number[]]> = { Chiptune: [[0, 5, 2, 6], [0, 4, 5, 3]], Electronic: [[0, 5, 2, 6], [5, 3, 0, 4]], Orchestral: [[0, 3, 4, 0], [0, 3, 4, 0]] }; // the chord of each bar, in minor and in major
const SEVEN = (scale: number[]) => (scale.length === 7 ? scale : scale.includes(3) && !scale.includes(4) ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11]), mod = (a: number, n: number) => ((a % n) + n) % n;
/** The chords a style likes, for bars that have none yet. */
export function road(style: string, s: Pick<Setting, 'key' | 'scale'>): Chord[] { const scale = SEVEN(s.scale), r = ROADS[style] ?? ROADS.Chiptune!; return r[scale.includes(3) ? 0 : 1].map(d => { const use = d === 4 || !scale.includes(3) ? scale : scale.map(x => (x === 11 ? 10 : x)); return triad({ key: s.key, scale: use }, s.key + use[d]!); }); } // in harmonic minor only the fifth chord has the raised note
const loud = (w: string) => (w.endsWith('!') ? 0.95 : w.endsWith('~') ? 0.5 : 0.78), LOUD: Record<string, number> = { X: 1, x: 0.75, o: 0.4 };
/** The hits of a beat, by drum. */
export function beat(f: Figure, len: number): Partial<Record<Lane, Note[]>> { const o: Partial<Record<Lane, Note[]>> = {}; for (const [lane, text] of Object.entries(f.lanes ?? {}) as [Lane, string][]) { const l: Note[] = []; for (let t = 0; t < len; t++) { const v = LOUD[text[t % text.length]!]; if (v) l.push({ t, d: 1, k: 60, v }); } o[lane] = l; } return o; }
/** The notes of a bassline, chords or a melody, on the chords that sound or else on the style's own. */
export function lay(f: Figure, s: Setting): Note[] {
  const scale = SEVEN(s.scale), own = road(f.style, s), bars = f.line!.split('/'), out: Note[] = []; let near: number[] = [];
  for (let b = 0; b * 16 < s.len; b++) {
    const chord = s.chord?.(b) ?? own[b % own.length]!, rel = mod(chord.root - s.key, 12); let deg = 0; for (let i = 0; i < 7; i++) if (Math.abs(scale[i]! - rel) < Math.abs(scale[deg]! - rel)) deg = i; const words = bars[b % bars.length]!.split(' '); if (f.part === 'chords') near = voice(chord, near);
    const base = f.part === 'bass' ? 36 : 60, pitch = (tone: number) => { const d = deg + tone; let k = s.key + scale[mod(d, 7)]! + 12 * Math.floor(d / 7); if (tone % 7 === 0 || [2, 4].includes(mod(tone, 7))) { const p = chord.pcs[[0, 2, 4].indexOf(mod(tone, 7))] ?? chord.pcs[0]!; k += mod(p - k + 6, 12) - 6; } return k; };
    const low = pitch(0), up = base + mod(low - base - (f.part === 'bass' ? 0 : 5), 12) + (f.part === 'bass' ? 0 : 5) - low; // the root sits in one octave, the rest above it
    for (const w of words) { const [t, d, tone] = w.split(':').map(x => parseFloat(x)) as [number, number, number], at = b * 16 + t; if (at >= s.len) continue; const n = { t: at, d: Math.min(d, s.len - at), v: loud(w) }; if (f.part === 'chords') for (const k of near) out.push({ ...n, k }); else out.push({ ...n, k: pitch(tone) + up }); }
  }
  return out;
}
