// The melody and beat wizard, a panel beside the notes. engine/wizard.ts makes them; here they are tried on the open pattern, then kept or put back.
import { useEffect, useRef } from 'react';
import { road, type Lane } from '../../engine/figures.ts';
import { chordAt, roleOf, type Chord } from '../../engine/hints.ts';
import type { Channel, Note, Pattern, Song } from '../../engine/types.ts';
import { beatOf, corners, LANES, melody } from '../../engine/wizard.ts';
import { isDrum, isKit } from './actions.ts';
import { play } from './audio.ts';
import { laneOf } from './figures.tsx';
import { context } from './hints.ts';
import { SCALES } from './presets.ts';
import { dropTrial, edit, keepTrial, trial, trialBase, ui, useSong } from './store.ts';
import { Store } from './tiny.ts';
import { I, IB, Icon, NOTES } from './ui.tsx';

interface Tune { seed: number; notes: number; rhythm: number; range: number; vibe: [number, number] }
interface Beat { seed: number; busy: number; off: number; fills: number; human: number; vibe: [number, number] }
const wiz = new Store({
  tune: { seed: 1, notes: 0.45, rhythm: 0.4, range: 0.45, vibe: [0.35, 0.45] } as Tune, beat: { seed: 1, busy: 0.4, off: 0.25, fills: 0.3, human: 0.3, vibe: [0.15, 0.15] } as Beat,
  key: null as number | null, scale: null as string | null, follow: true, low: null as boolean | null, loose: false, locks: {} as Partial<Record<Lane, Beat | null>>, // locks: the lines that stay, with the settings that made them, or null for what stands in the song. null: as the song has it, or as the channel's name and notes say
  part: null as [number, number] | null, back: [] as (Tune | Beat)[], ahead: [] as (Tune | Beat)[], // part: only these steps of the pattern
});
const LANE: Record<Lane, string> = { kick: 'Kick', snare: 'Snare', hat: 'Hats', open: 'Open hat', tom: 'Toms' }, GM: Record<Lane, number[]> = { kick: [36, 35], snare: [38, 40, 37, 39], hat: [42, 44], open: [46], tom: [45, 47, 50, 43, 48, 41] };
const PADS = { tune: ['Hook', 'Leaping', 'Flowing', 'Chords'], beat: ['Four on the floor', 'Broken', 'Half time', 'Tribal'] } as const, ABOUT = { tune: ['a few notes that come back', 'big jumps', 'step by step', 'notes that ring together'], beat: ['a kick on every beat', 'kicks between the beats', 'the snare on three', 'toms lead'] } as const;
const seed = () => 1 + Math.floor(Math.random() * 1e6), rhythmic = (c?: Channel) => !!c && (isDrum(c.inst) || isKit(c.inst));

/** Writes what the settings say into the open pattern. Every call starts again from the song as it was before the first. */
function write() {
  if (ui.v.trying?.key !== 'wiz' && Object.values(wiz.v.locks).some(Boolean)) wiz.set(v => ({ locks: Object.fromEntries(Object.keys(v.locks).map(l => [l, null])) })); // what was kept is in the song now
  if (ui.v.trying && ui.v.trying.key !== 'wiz') keepTrial(); const s = trialBase(), w = wiz.v, pat = ui.v.pat, ch = ui.v.ch, c = s.channels.find(x => x.id === ch), p = s.patterns.find(x => x.id === pat); if (!c || !p) return;
  const drums = rhythmic(c), long = !drums && p.len === 16 && !Object.values(p.notes).some(l => l.length) && !s.tracks.some(t => t.clips.some(x => x.p === pat)) ? 64 : p.len; // a tune needs room, and an empty pattern can give it
  const a = Math.min(w.part?.[0] ?? 0, long - 1), b = Math.min(w.part?.[1] ?? long, long), len = Math.max(1, b - a), out = (l: Note[] = []) => l.filter(n => n.t < a - 0.01 || n.t >= b - 0.01), at = (l: Note[]) => l.map(n => ({ ...n, t: n.t + a }));
  if (drums) {
    const beats = new Map<Beat, Record<Lane, Note[]>>(), of = (l: Lane) => { const x = w.locks[l] ?? w.beat; let y = beats.get(x); if (!y) beats.set(x, (y = beatOf({ ...x, len, loose: w.loose }))); return y[l]; }, free = LANES.filter(l => w.locks[l] !== null), cuts = c.inst.cuts?.length, kit = isKit(c.inst);
    trial({ ch, name: 'a beat', key: 'wiz' }, d => { const q = d.patterns.find(x => x.id === pat); if (!q) return;
      if (kit) { const keyOf = (l: Lane, i: number) => (cuts ? 60 + LANES.indexOf(l) % cuts : l === 'tom' ? GM.tom[i % 3]! : GM[l][0]!), mine = new Set(free.flatMap(l => (cuts ? [keyOf(l, 0)] : GM[l]))); q.notes[ch] = [...(q.notes[ch] ?? []).filter(n => !mine.has(n.k) || n.t < a - 0.01 || n.t >= b - 0.01), ...free.flatMap(l => at(of(l)).map((n, i) => ({ ...n, k: keyOf(l, i) })))]; return; }
      for (const l of free) { const there = laneOf({ ...d, channels: [...d.channels] }, l, ui.v.figStyle); if (!of(l).length && !d.channels.some(x => x.id === there)) continue; const id = laneOf(d, l, ui.v.figStyle); q.notes[id] = [...out(q.notes[id]), ...at(of(l))]; } });
  } else {
    const key = w.key ?? s.key, scale = SCALES[w.scale ?? s.scale] ?? SCALES.minor!, chords = w.follow ? around(s, p, c, key, scale) : null, notes = melody({ ...w.tune, key, scale, len, bass: w.low ?? lowOf(p, c), ...(chords ? { chord: t => chords(t + a) } : {}) });
    trial({ ch, name: 'a melody', key: 'wiz' }, d => { const q = d.patterns.find(x => x.id === pat); if (!q) return; q.len = long; q.notes[ch] = [...out(q.notes[ch]), ...at(notes)]; });
  }
  if (!ui.v.playing && ui.v.trying?.key === 'wiz') { ui.set({ mode: 'pattern' }); void play().catch(() => {}); }
}
const lowOf = (p: Pattern, c: Channel) => roleOf(p.notes[c.id] ?? [], `${c.name} ${c.inst.label ?? ''}`) === 'bass';
/** The chords the tune goes with: what sounds in the other channels and the ghosts, or a progression that suits the scale. */
function around(s: Song, p: Pattern, c: Channel, key: number, scale: number[]): (t: number) => Chord | null { const ghosts = s.patterns.filter(x => ui.v.ghostPats.includes(x.id) && x.id !== p.id), ctx = { ...context(s, p, c, ghosts, true), key, scale }; if (!ctx.others.length) { const r = road(ui.v.figStyle, { key, scale }); return t => r[Math.floor(t / 16) % r.length]!; } const memo = new Map<number, Chord | null>(); return t => { let x = memo.get(t); if (x === undefined) memo.set(t, (x = chordAt(ctx, t))); return x; }; }

/** The square with a corner for each character. Everything between is a mix. */
function Pad({ v, set, names, about }: { v: [number, number]; set: (v: [number, number]) => void; names: readonly string[]; about: readonly string[] }) {
  const box = useRef<HTMLDivElement>(null), to = (e: React.PointerEvent) => { const b = box.current!.getBoundingClientRect(), r = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 100) / 100; set([r((e.clientX - b.left) / b.width), r((e.clientY - b.top) / b.height)]); }, w = corners(v), text = names.map((n, i) => [n, w[i]!] as const).filter(x => x[1] >= 0.05).sort((a, b) => b[1] - a[1]).map(([n, x]) => `${n} ${Math.round(x * 100)}%`).join(', ');
  return <div ref={box} className="vibe" role="slider" tabIndex={0} aria-label="Character" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v[0] * 100)} aria-valuetext={text} data-tip={names.map((n, i) => `${n}: ${about[i]}`).join('. ')} onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); to(e); }} onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) to(e); }}
    onKeyDown={e => { const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); const by = e.shiftKey ? 0.2 : 0.05, r = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 100) / 100; set([r(v[0] + d[0] * by), r(v[1] + d[1] * by)]); }}>
    {names.map((n, i) => <span key={n} className={'c' + i} style={{ opacity: 0.45 + 0.55 * w[i]! }}>{n}</span>)}<i style={{ left: v[0] * 100 + '%', top: v[1] * 100 + '%' }} /></div>;
}
const Slide = ({ name, tip, v, set }: { name: string; tip: string; v: number; set: (v: number) => void }) => <label data-tip={tip}><span>{name}</span><input type="range" aria-label={name} min="0" max="100" value={Math.round(v * 100)} onChange={e => set(+e.target.value / 100)} /></label>;

/** part: the steps the chosen notes cover, if any are chosen. */
export function Wizard({ part }: { part: [number, number] | null }) {
  const w = wiz.use(v => v), pat = ui.use(u => u.pat), ch = ui.use(u => u.ch), trying = ui.use(u => u.trying?.key === 'wiz'), c = useSong(s => s.channels.find(x => x.id === ch)), p = useSong(s => s.patterns.find(x => x.id === pat)), root = useSong(s => s.key), scale = useSong(s => s.scale), drums = rhythmic(c), what = drums ? 'beat' as const : 'tune' as const, at = useRef(''), cur = w[what];
  // What was tried stays when another pattern or channel is opened.
  useEffect(() => { const now = pat + ch; if (at.current && at.current !== now) { if (ui.v.trying?.key === 'wiz') keepTrial(); wiz.set({ part: null, locks: {} }); } at.current = now; }, [pat, ch]); useEffect(() => () => { if (ui.v.trying?.key === 'wiz') keepTrial(); }, []);
  const chosen = part?.join(); useEffect(() => { if (part && ui.v.trying?.key !== 'wiz') wiz.set({ part }); }, [chosen]); // it stays after the first try has replaced the notes that were chosen
  if (!c || !p) return null;
  const set = (x: Partial<Tune> | Partial<Beat>) => { wiz.set(v => ({ [what]: { ...v[what], ...x } })); write(); }, more = (x: Parameters<typeof wiz.set>[0]) => { wiz.set(x); if (ui.v.trying?.key === 'wiz') write(); }, dice = () => { wiz.set(v => ({ back: [...v.back, v[what]].slice(-20), ahead: [], [what]: { ...v[what], seed: seed() } })); write(); }, go = (d: 1 | -1) => { const from = d < 0 ? w.back : w.ahead, x = from.at(-1); if (!x || ('busy' in x) !== drums) return; wiz.set(v => ({ back: d < 0 ? v.back.slice(0, -1) : [...v.back, v[what]], ahead: d < 0 ? [...v.ahead, v[what]] : v.ahead.slice(0, -1), [what]: x })); write(); }, able = (l: (Tune | Beat)[]) => { const x = l.at(-1); return !!x && 'busy' in x === drums; };
  const key = w.key ?? root, sc = w.scale ?? scale, other = key !== root || sc !== scale, low = w.low ?? lowOf(trialBase().patterns.find(x => x.id === pat) ?? p, c), bars = (a: number, b: number) => (a % 16 || b % 16 ? `steps ${a + 1} to ${b}` : b - a === 16 ? `bar ${a / 16 + 1}` : `bars ${a / 16 + 1} to ${b / 16}`);
  return <aside className="wizard" aria-label="Wizard" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); if (trying) dropTrial(); else ui.set({ wizard: false }); } }}><div className="row"><h2 className="grow cut">{drums ? 'Beat wizard' : 'Melody wizard'}</h2><IB i={I.undo} tip="The one before" off={!able(w.back)} run={() => go(-1)} /><IB i={I.redo} tip="The one after" off={!able(w.ahead)} run={() => go(1)} /><IB i={I.x} tip="Close the wizard" k="W" run={() => ui.set({ wizard: false })} /></div>
    <button className="main" onClick={dice}><span className="row" style={{ justifyContent: 'center', gap: 7 }}><Icon p={I.dice!} />{drums ? 'A new beat' : 'A new melody'}</span></button>
    {trying && <div className="row trynow" role="status"><button className="small on grow" onClick={keepTrial}>Keep it</button><button className="small ghost grow" aria-label="Put back" onClick={dropTrial}>Put back <kbd>Esc</kbd></button></div>}
    {w.part && <p className="sm dim">Only {bars(...w.part)}, where notes were chosen. <button className="link" onClick={() => more({ part: null })}>The whole pattern</button></p>}
    <Pad v={cur.vibe} set={vibe => set({ vibe })} names={PADS[what]} about={ABOUT[what]} />
    {'busy' in cur ? <div className="slides"><Slide name="Busy" tip="How many hits" v={cur.busy} set={busy => set({ busy })} /><Slide name="Off the beat" tip="Hits between the beats" v={cur.off} set={off => set({ off })} /><Slide name="Fills" tip="A roll of snare and toms at the end" v={cur.fills} set={fills => set({ fills })} /><Slide name="Human" tip="Small differences in strength, as a drummer has them" v={cur.human} set={human => set({ human })} /><label className="row"><input type="checkbox" checked={w.loose} onChange={e => more({ loose: e.target.checked })} />Human timing too</label><div role="group" aria-label="Keep a line as it is" className="row wrap" style={{ gap: 4 }}>{LANES.map(l => { const on = l in w.locks; return <button key={l} className={'tag row' + (on ? ' on' : '')} style={{ gap: 5 }} aria-pressed={on} aria-label={`Lock ${LANE[l]}`} data-tip={on ? `${LANE[l]}: stays as it is` : `Keep ${LANE[l].toLowerCase()} while the rest changes`} onClick={() => lock(l)}><Icon p={on ? I.locked : I.unlocked} s={10} />{LANE[l]}</button>; })}</div></div>
      : <div className="slides"><Slide name="Notes" tip="How many" v={cur.notes} set={notes => set({ notes })} /><Slide name="Rhythm" tip="Left: even. Right: long and short, on and off the beat" v={cur.rhythm} set={rhythm => set({ rhythm })} /><Slide name="Range" tip="How far up and down it goes" v={cur.range} set={range => set({ range })} />
        <div className="row"><select aria-label="Root of the melody" value={key} onChange={e => more({ key: +e.target.value === root ? null : +e.target.value })}>{NOTES.map((n, i) => <option key={n} value={i}>{n}</option>)}</select><select aria-label="Scale of the melody" className="grow" value={sc} onChange={e => more({ scale: e.target.value === scale ? null : e.target.value })}>{Object.keys(SCALES).map(n => <option key={n}>{n}</option>)}</select></div>{other && <button className="small" onClick={() => { const tryingNow = ui.v.trying?.key === 'wiz'; if (tryingNow) keepTrial(); edit(s => { s.key = key; s.scale = sc; }); wiz.set({ key: null, scale: null }); }}>Make {NOTES[key]} {sc} the key of the song</button>}
        <label className="row" data-tip="What sounds in the other channels and in the ghosts. Without any, a progression that suits the scale"><input type="checkbox" checked={w.follow} onChange={e => more({ follow: e.target.checked })} />Follow the chords</label><label className="row"><input type="checkbox" checked={low} onChange={e => more({ low: e.target.checked })} />Low, as a bass</label></div>}</aside>;
}
/** Holds a line as it sounds now, or lets it go. */
function lock(l: Lane) { wiz.set(v => { const { [l]: was, ...rest } = v.locks; return { locks: was !== undefined ? rest : { ...rest, [l]: ui.v.trying?.key === 'wiz' ? v.beat : null } }; }); }
