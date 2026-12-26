// Coming back after a while: the song that was open, one press to hear it, and what agents asked for. And the check of a song.
import { todoFor, waiting } from './todo.tsx';
import { example } from '../../engine/examples.ts';
import { review, type Remark } from '../../engine/review.ts';
import { isDrum } from './actions.ts';
import { cue, live, seek, toggle, toggleSong } from './audio.ts';
import { createSong, doc, go, lib, oops, ui, useSong } from './store.ts';
import { STYLES, styleSong } from './styles.ts';
import type { Instrument } from '../../engine/types.ts';
import { I, IB, Icon, Pop } from './ui.tsx';

const ago = (ms: number) => { const h = ms / 36e5, d = Math.round(h / 24); return h < 24 ? 'earlier today' : d < 2 ? 'yesterday' : d < 14 ? `${d} days ago` : d < 60 ? `${Math.round(d / 7)} weeks ago` : d < 700 ? `${Math.round(d / 30)} months ago` : 'years ago'; };
/** Shown once on opening, after six hours or more away. */
export function Welcome() {
  const on = ui.use(u => u.welcome), playing = ui.use(u => u.playing), pat = ui.use(u => u.pat), ch = ui.use(u => u.ch), item = doc.use(d => d.item), song = useSong(s => s), open = waiting(lib.use(l => l.requests), ui.use(todoFor)); if (!on || (!item && !open.length)) return null;
  const p = song.patterns.find(x => x.id === pat), c = song.channels.find(x => x.id === ch), hide = () => ui.set({ welcome: false }), laid = song.tracks.some(t => t.clips.length);
  return <section className="welcome" aria-label="Where you left off"><div className="grow"><strong>{item ? <>You left off in {song.name}</> : 'Welcome back'}</strong>{item && <span className="dim">, {ago(Date.now() - Date.parse(item.updated))}: pattern {p?.name}, channel {c?.name}</span>}{open.length > 0 && <span className="dim">. {open.length === 1 ? `Still to do: "${open[0]!.name}"` : `${open.length} things to do: ${open.slice(0, 3).map(r => r.name).join(', ')}${open.length > 3 ? '…' : ''}`}</span>}</div>
    {item && <button className="main" onClick={() => { if (laid) toggleSong(); else { ui.set({ mode: 'pattern' }); toggle(); } }}><span className="row" style={{ gap: 6 }}><Icon p={playing ? I.stop! : I.play!} />{playing ? 'Stop' : laid ? 'Hear the song' : 'Hear the pattern'}</span></button>}{open.length > 0 && <button onClick={() => { go('library'); hide(); }}>See the to-do list</button>}<IB i={I.x!} tip="Close this" run={hide} /></section>;
}

/** "What's missing?" Asked for, never pushed. */
export function Review() {
  const show = (r: Remark, close: () => void) => { close(); if (r.pat) { ui.set({ pat: r.pat, ...(r.ch ? { ch: r.ch } : {}) }); go('patterns', r.t === undefined ? '' : 'list'); } else if (r.ch) { ui.set({ ch: r.ch }); go('patterns'); } else if (r.t !== undefined) { seek(r.t); if (!ui.v.playing) { cue.song = r.t; live.pos = r.t; } } };
  return <Pop i={I.check!} tip="What's missing? A few plain hints about this song">{close => { const l = review(doc.v.song, c => isDrum(c.inst) || /kick|noise/i.test(c.name)); return <div className="col" style={{ width: 380, gap: 10 }}><h2>What's missing?</h2>{l.length ? l.map(r => <article key={r.text} className="remark"><p>{r.text}</p><p className="dim sm">{r.tip}</p>{(r.pat || r.ch || r.t !== undefined) && <button className="small" onClick={() => show(r, close)}>Show me</button>}</article>) : <p>Nothing stands out. Trust your ears from here.</p>}<p className="dim sm">These look at the notes, not at how it sounds. Ignore any you disagree with.</p></div>; }}</Pop>;
}
/** Opens a finished example of a style as a song of its own. */
export const openExample = (style: string, recorded: (prog: number) => Instrument | undefined) => void createSong(example(style, styleSong(style, `Example: ${style.toLowerCase()}`, '', recorded))).then(() => { ui.set({ figStyle: style }); go('playlist'); }).catch(oops);
export const EXAMPLES = Object.keys(STYLES);
