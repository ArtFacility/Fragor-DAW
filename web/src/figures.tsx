// Ready figures and starters: tried out on the open pattern, then kept or refused.
import { beat, FIGURES, lay, type Figure, type Lane, type Part } from '../../engine/figures.ts';
import { nameChord } from '../../engine/hints.ts';
import { channel, COLORS, pattern } from '../../engine/song.ts';
import type { Channel, Note, Song } from '../../engine/types.ts';
import { isDrum } from './actions.ts';
import { play } from './audio.ts';
import { drumKind } from './hints.ts';
import { PRESETS, SCALES } from './presets.ts';
import { doc, dropTrial, edit, keepTrial, trial, ui } from './store.ts';
import { STYLES } from './styles.ts';
import { dragProps, I, Pop } from './ui.tsx';
import { roleOf } from '../../engine/hints.ts';

const PARTS: [Part, string][] = [['drums', 'Beats'], ['bass', 'Basslines'], ['chords', 'Chords'], ['lead', 'Tunes and arpeggios']];
const USE: Record<string, Record<Part | Lane, [string, string]>> = { // the channel and sound to add when the song has none that fits
  Chiptune: { drums: ['Kick', 'Chip kick'], kick: ['Kick', 'Chip kick'], snare: ['Noise', 'Chip noise'], hat: ['Hat', 'Closed hat'], open: ['Open hat', 'Open hat'], tom: ['Tom', 'Tom'], bass: ['Bass', 'Triangle bass'], chords: ['Harmony', 'Thin lead'], lead: ['Lead', 'Square lead'] },
  Electronic: { drums: ['Kick', 'Hard kick'], kick: ['Kick', 'Hard kick'], snare: ['Clap', 'Clap'], hat: ['Hat', 'Closed hat'], open: ['Open hat', 'Open hat'], tom: ['Tom', 'Tom'], bass: ['Bass', 'Reese'], chords: ['Pad', 'Warm pad'], lead: ['Lead', 'Wide saws'] },
  Orchestral: { drums: ['Timpani', 'Timpani'], kick: ['Bass drum', 'Deep kick'], snare: ['Snare', 'Tight snare'], hat: ['Shaker', 'Closed hat'], open: ['Cymbal', 'Open hat'], tom: ['Timpani', 'Timpani'], bass: ['Cellos', 'Synth strings'], chords: ['Violins', 'Synth strings'], lead: ['Celesta', 'Music box'] },
};
const named = (n: string) => PRESETS.flatMap(g => g.items).find(i => i.name === n)!.inst, words = (c: Channel) => `${c.name} ${c.inst.label ?? ''}`;
const part = (s: Song, c: Channel): Part => { if (isDrum(c.inst) || /kick|noise|drum/i.test(c.name)) return 'drums'; const r = roleOf(s.patterns.flatMap(p => p.notes[c.id] ?? []), words(c)); return r === 'melody' ? 'lead' : r; };
/** The channel for a part: the chosen one if it suits, or the first that does, or a new one. */
function find(s: Song, f: Figure, on = ''): string { const cur = s.channels.find(c => c.id === (on || ui.v.ch)); if (cur && (on ? part(s, cur) !== 'drums' : part(s, cur) === f.part)) return cur.id; const c = s.channels.find(c => part(s, c) === f.part) ?? (f.part === 'lead' ? undefined : s.channels.find(c => part(s, c) !== 'drums' && !s.patterns.some(p => p.notes[c.id]?.length) && words(c).toLowerCase().includes(f.part.slice(0, 4)))); return c?.id ?? make(s, f.style, f.part); }
function make(s: Song, style: string, what: Part | Lane): string { const [n, p] = USE[style]![what], c = channel(n, { ...structuredClone(named(p)), label: p }, COLORS[s.channels.length % COLORS.length]!, what === 'chords' || what === 'open' ? 0.55 : 0.75); s.channels.push(c); return c.id; }
export const laneOf = (s: Song, l: Lane, style: string) => { const open = (c: Channel) => /open|ride|cymbal|crash/i.test(words(c)), drums = s.channels.filter(c => part(s, c) === 'drums'); return drums.find(c => (l === 'open' ? open(c) : l === 'hat' ? drumKind(c) === 'hat' && !open(c) && !/noise/i.test(c.name) : l === 'snare' ? /noise/i.test(c.name) || ['snare', 'clap'].includes(drumKind(c)) : drumKind(c) === l))?.id ?? make(s, style, l); };
/** Writes a figure into a pattern of a draft song. Returns the channel it landed on. */
function write(d: Song, pat: string, f: Figure, on = ''): string {
  const p = d.patterns.find(x => x.id === pat)!; if (f.part === 'drums') { let first = ''; const b = beat(f, p.len); for (const l of Object.keys(b) as Lane[]) { const id = laneOf(d, l, f.style); first ||= id; p.notes[id] = b[l]!; } return first; }
  const id = find(d, f, on), other = d.channels.filter(c => c.id !== id && part(d, c) !== 'drums').flatMap(c => { const l = p.notes[c.id] ?? []; return part(d, c) === f.part ? [] : l; }), key = { key: d.key, scale: SCALES[d.scale] ?? SCALES.minor! };
  const chord = (b: number) => { const l = other.filter(n => n.t < b * 16 + 16 && n.t + n.d > b * 16).map(n => ({ k: n.k, w: Math.min(n.d, 16) })); return l.length ? nameChord(l, key) : null; }; const notes: Note[] = lay(f, { ...key, len: p.len, ...(other.length ? { chord } : {}) }); p.notes[id] = notes; return id;
}
/** Puts a figure on the open pattern for a listen. The pattern starts playing if nothing does. on: the channel it was dropped on. */
export function tryFigure(name: string, on = '') {
  const f = FIGURES.find(x => x.name === name)!, pat = ui.v.pat; let ch = ''; const empty = (s: Song) => !Object.values(s.patterns.find(p => p.id === pat)?.notes ?? {}).some(l => l.length); trial({ ch: ui.v.ch, name, key: 'fig' }, d => { const p = d.patterns.find(x => x.id === pat); if (!p) return; if (empty(d) && p.len === 16 && f.part !== 'drums' && !d.tracks.some(t => t.clips.some(c => c.p === pat))) p.len = 64; ch = write(d, pat, f, on); }); if (ch && f.part !== 'drums') ui.set({ ch }); if (!ui.v.playing) { ui.set({ mode: 'pattern' }); void play().catch(() => {}); }
}
const STARTER: Record<string, [string, string[]][]> = { Chiptune: [['Adventure', ['Running beat', 'Octave bounce', 'Arpeggio']], ['Boss', ['Boss beat', 'Gallop', 'Offbeat stabs']], ['Town', ['Stroll', 'Walking', 'Bright halves']]], Electronic: [['Club', ['Four on the floor', 'Off the beat', 'House chords']], ['Chase', ['Broken beat', 'Rolling', 'Wide pad']], ['Night drive', ['Half time', 'Long and low', 'Pumping']]], Orchestral: [['Mischief', ['Sneaking', 'Tiptoe', 'Plucked waltz feel']], ['March', ['March', 'Driving', 'Pulse']], ['Wonder', ['Sneaking', 'Pedal', 'Slow strings', 'Harp run']]] };
/** Adds a new four-bar pattern with a beat, a bass and chords that belong together. */
function starter(style: string, name: string, figs: string[]) {
  const names = doc.v.song.patterns.map(p => p.name); let n = name, i = 2; while (names.includes(n)) n = `${name} ${i++}`; const p = pattern(n, COLORS[names.length % COLORS.length]!, 64), order = ['chords', 'bass', 'lead', 'drums']; edit(d => { const blank = d.patterns.findIndex(x => x.id === ui.v.pat && !Object.keys(x.notes).length && !d.tracks.some(t => t.clips.some(c => c.p === x.id))); if (blank >= 0) p.id = d.patterns[blank]!.id; d.patterns.splice(blank >= 0 ? blank : d.patterns.length, blank >= 0 ? 1 : 0, p); for (const f of figs.map(x => FIGURES.find(y => y.name === x)!).sort((a, b) => order.indexOf(a.part) - order.indexOf(b.part))) write(d, p.id, f); }); ui.set({ pat: p.id, page: 0 }); void style;
  if (!ui.v.playing) { ui.set({ mode: 'pattern' }); void play().catch(() => {}); }
}
export function Figures() {
  const style = ui.use(u => u.figStyle), trying = ui.use(u => u.trying);
  return <Pop i={I.spark!} tip="Ready figures: beats, basslines, chords">{close => <div className="col" style={{ width: 380, gap: 8 }}><div className="seg" role="group" aria-label="Style">{Object.keys(STYLES).map(s => <button key={s} className={'grow small' + (s === style ? ' on' : '')} aria-pressed={s === style} onClick={() => ui.set({ figStyle: s })}>{s}</button>)}</div>
    <h3>A whole start</h3><div className="kinds three">{STARTER[style]!.map(([n, f]) => <button key={n} data-tip={`A new pattern: ${f.join(', ').toLowerCase()}`} onClick={() => { starter(style, n, f); close(); }}>{n}</button>)}</div><hr />
    <p className="dim sm">Click one to hear it in this pattern, in your key and on the chords that are there. Click others to compare, then keep one. Or drag it onto a channel.</p>
    {PARTS.map(([p, n]) => <div key={p}><h3 style={{ marginBottom: 4 }}>{n}</h3><div className="kinds three">{FIGURES.filter(f => f.style === style && f.part === p).map(f => <button key={f.name} className={trying?.name === f.name ? 'on' : ''} aria-pressed={trying?.name === f.name} data-tip={f.about} {...dragProps({ kind: 'fig', name: f.name })} onClick={() => tryFigure(f.name)}>{f.name}</button>)}</div></div>)}
    {trying?.key === 'fig' && <div className="row"><button className="small on" onClick={() => { keepTrial(); close(); }}>Keep it</button><button className="small ghost" onClick={dropTrial}>Put back</button></div>}</div>}</Pop>;
}
/** Shown while a figure is only tried, wherever the panel went. */
export function TryingFigure() { const t = ui.use(u => u.trying); return t?.key === 'fig' ? <div className="trybar up" role="status"><span>Trying {t.name}</span><button className="small on" onClick={keepTrial}>Keep it</button><button className="small ghost" onClick={dropTrial}>Put back</button></div> : null; }
