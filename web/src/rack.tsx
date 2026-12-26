import { Here } from './cursors.tsx';
import { memo, useEffect, useRef, useState } from 'react';
import { FX } from '../../engine/defs.ts';
import type { Channel, FxType, Pattern } from '../../engine/types.ts';
import { addChannel, addFx, automate, copyChannel, instName, isDrum, newPattern, partsOf, removeChannel, removePattern, savedOf, swapInst, toggleStep } from './actions.ts';
import { broken, heard, live, onTick, tap } from './audio.ts';
import { Figures, TryingFigure, tryFigure } from './figures.tsx';
import { drumSpots } from './hints.ts';
import { PatternLength } from './roll.tsx';
import { visiting } from './about.ts';
import { placeSaved } from './patshelf.tsx';
import { doc, edit, go, itemOf, lib, oops, ui, useSong } from './store.ts';
import { Tip } from './tips.tsx';
import { ask, dragProps, I, IB, Icon, Knob, openMenu, PAN, useDrop, VOL } from './ui.tsx';
import { COLORS } from '../../engine/song.ts';

/** The notes of a pattern as one small drawing, in step units across and 24 units down. */
export function miniPath(p: Pattern, only?: string): string {
  const all = Object.entries(p.notes).filter(([c]) => !only || c === only), ns = all.flatMap(([, n]) => n).filter(n => n.t < p.len); if (!ns.length) return ''; let lo = 127, hi = 0; for (const n of ns) { lo = Math.min(lo, n.k); hi = Math.max(hi, n.k); }
  if (hi === lo) return all.map(([, l], i) => l.filter(n => n.t < p.len).map(n => `M${n.t} ${(i % 8) * 3}h${Math.max(0.5, Math.min(n.d, p.len - n.t) - 0.15)}v2.4h-${Math.max(0.5, Math.min(n.d, p.len - n.t) - 0.15)}z`).join('')).join('');
  const h = Math.max(1.2, Math.min(4, 24 / (hi - lo + 1))); return ns.map(n => { const w = Math.max(0.4, Math.min(n.d, p.len - n.t) - 0.1); return `M${+n.t.toFixed(2)} ${((hi - n.k) / (hi - lo) * (24 - h)).toFixed(1)}h${w.toFixed(2)}v${h.toFixed(1)}h-${w.toFixed(2)}z`; }).join('');
}
const cache = new WeakMap<Pattern, string>(); export const mini = (p: Pattern) => { let v = cache.get(p); if (v === undefined) cache.set(p, (v = miniPath(p))); return v; };

const cutName = (g = 0) => (g === 0 ? 'nothing' : g < 0 ? 'its own next note' : `group ${g}`), others = (c: Channel, g: number) => { const l = doc.v.song.channels.filter(x => x.id !== c.id && x.cut === g).map(x => x.name); return l.length ? `, with ${l.join(', ')}` : ''; };
const colorMenu = (set: (c: string) => void) => COLORS.map((c, i) => ({ label: ['Amber', 'Blue', 'Pink', 'Teal', 'Green', 'Coral', 'Lilac', 'Olive'][i]!, run: () => set(c) }));
/** One pattern: click to pick it, drag it onto a track. */
function Card({ p, cur, uses, first }: { p: Pattern; cur: boolean; uses: number; first: boolean }) {
  const ch = (f: (p: Pattern) => void) => edit(d => { const x = d.patterns.find(x => x.id === p.id); if (x) f(x); }), rename = async () => { const n = await ask('Pattern name', p.name, 'Rename'); if (n) ch(x => { x.name = n; }); }, list = ui.v.room === 'playlist';
  return <button data-at={'pat:' + p.id} className={'pat' + (cur ? ' on' : '')} aria-pressed={cur} style={{ borderTopColor: p.color }} {...dragProps({ kind: 'pat', id: p.id })} onClick={() => ui.set({ pat: p.id })} onDoubleClick={() => { if (list) go('patterns', 'list'); else void rename(); }}
    onContextMenu={e => { ui.set({ pat: p.id }); openMenu(e, [...(list ? [{ label: 'Open its notes', run: () => go('patterns', 'list') }] : []), { label: 'Rename', run: () => void rename() }, { label: 'Duplicate', run: () => newPattern(true) }, ...(visiting() ? [] : [{ label: 'Save to the library', run: () => ui.set({ savePat: p.id }) }]), { label: 'Colour', run: () => openMenu(e, colorMenu(c => ch(x => { x.color = c; }))) }, { label: 'Move earlier', off: first, run: () => edit(d => { const i = d.patterns.findIndex(x => x.id === p.id); d.patterns.splice(i - 1, 0, ...d.patterns.splice(i, 1)); }) }, '-', { label: `Delete${uses ? ` with its ${uses} clip${uses > 1 ? 's' : ''}` : ''}`, bad: true, run: () => removePattern(p.id) }]); }}>
    <Here room={list ? 'playlist' : 'patterns'} pat={p.id} /><span className="row" style={{ justifyContent: 'space-between' }}><span className="cut">{p.name}</span><span className="mono dim" style={{ fontSize: 11 }} title={`Used ${uses} times in the playlist, ${p.len / 16} bars long`}>{uses || '–'}</span></span><svg viewBox={`0 0 ${p.len} 24`} preserveAspectRatio="none" aria-hidden="true"><path d={mini(p)} fill={p.color} /></svg></button>;
}
const useUses = () => { const tracks = useSong(s => s.tracks), uses = new Map<string, number>(); for (const t of tracks) for (const c of t.clips) uses.set(c.p, (uses.get(c.p) ?? 0) + 1); return uses; };
/** The strip of patterns above the channel rack. */
export function Patterns() {
  const pats = useSong(s => s.patterns), cur = ui.use(u => u.pat), back = ui.use(u => u.back), uses = useUses(), [over, drop] = useDrop(d => d.kind === 'saved', d => { const i = d.kind === 'saved' && itemOf(d.id); if (i) void placeSaved(i).catch(oops); });
  return <section aria-label="Patterns" className={'pats' + (over ? ' over' : '')} {...drop}>{back && <button className="new on" data-tip="Back to where you were in the playlist" onClick={() => go('playlist')}><span className="row" style={{ gap: 6 }}><Icon p={I.back} />Playlist</span></button>}{pats.map(p => <Card key={p.id} p={p} cur={p.id === cur} uses={uses.get(p.id) ?? 0} first={pats[0] === p} />)}
    <IB cls="new" i={I.plus} tip="New pattern" run={() => newPattern()} /><IB cls="new" i={I.copy} tip="Duplicate this pattern" run={() => newPattern(true)} /><SimpleSwitch /></section>;
}
/** Simple mode: one instrument per pattern, and only what writing notes takes. Nothing in the song changes. */
function SimpleSwitch() {
  const on = ui.use(u => u.simple), pat = ui.use(u => u.pat), ch = ui.use(u => u.ch), song = useSong(s => s);
  useEffect(() => { if (!on) return; const l = partsOf(song, pat); if (l.length && !l.some(x => x.chans.includes(ch)) && !(l[0]!.name === 'Drums' && song.channels.some(c => c.id === ch && isDrum(c.inst)))) ui.set({ ch: l[0]!.id }); }, [on, song, pat, ch]);
  return <button className={'simple' + (on ? ' on' : '')} aria-pressed={on} data-tip={on ? 'Show the channel rack, the browser and every tool again' : 'Simple mode: one instrument per pattern, and only the notes in sight'} onClick={() => ui.set({ simple: !on, pick: false })}><span className="row" style={{ gap: 6 }}><Icon p={I.simple} />Simple</span></button>;
}
/** Beside the playlist: every pattern, ready to place, or the audio effects to drop on tracks. */
export function Shelf() {
  const pats = useSong(s => s.patterns), cur = ui.use(u => u.pat), open = ui.use(u => u.side), tab = ui.use(u => u.sideTab), uses = useUses(), [q, setQ] = useState(''), hits = pats.filter(p => p.name.toLowerCase().includes(q.toLowerCase()));
  if (!open) return <aside className="side shut" aria-label="Patterns"><IB i={I.right} tip="Open the pattern panel" run={() => ui.set({ side: true })} /></aside>;
  return <aside className="side" aria-label="Patterns"><div className="bar tabs" style={{ gap: 0, padding: '0 6px' }}>{([['patterns', 'Patterns'], ['effects', 'Effects']] as const).map(([k, n]) => <button key={k} className={tab === k ? 'on' : ''} aria-pressed={tab === k} onClick={() => ui.set({ sideTab: k })}>{n}</button>)}<IB cls="end" i={I.left} tip="Fold the panel away" run={() => ui.set({ side: false })} /></div>
    {tab === 'patterns' ? <><div className="row" style={{ padding: '8px 10px', gap: 4 }}><input type="search" aria-label="Search patterns" placeholder="Search" className="grow" value={q} onChange={e => setQ(e.target.value)} /><IB i={I.plus} tip="New pattern, opened for editing" run={() => { newPattern(); go('patterns', 'list'); }} /><IB i={I.copy} tip="Duplicate this pattern" run={() => newPattern(true)} /></div><div className="list cards">{hits.map(p => <Card key={p.id} p={p} cur={p.id === cur} uses={uses.get(p.id) ?? 0} first={pats[0] === p} />)}{!hits.length && <p className="dim sm">No pattern is called that.</p>}<p className="dim sm">Click one, then click a track to place it. Or drag it there. Double-click to edit its notes.</p></div></>
      : <div className="list" style={{ paddingTop: 10 }}><p className="dim sm" style={{ marginBottom: 8 }}>Drag onto a track, or click to add it to the chosen track.</p>{(Object.keys(FX) as FxType[]).map(t => <button key={t} className="shelf" {...dragProps({ kind: 'fx', type: t })} onClick={() => { addFx(ui.v.track.startsWith('send/') || ui.v.track === 'master' ? ui.v.track : 'tr/' + ui.v.track, t); ui.set({ tab: 'track', tray: true }); }}><span className="dot" style={{ background: 'var(--violet2)' }} />{FX[t].name}</button>)}</div>}</aside>;
}

const Row = memo(function Row({ c, p, page, sel }: { c: Channel; p: Pattern; page: number; sel: boolean }) {
  lib.use(l => l.items); const lost = broken.use(b => b.why[c.inst.sample ?? '']), changed = savedOf(c)?.changed, hinting = ui.use(u => u.hints && sel && !u.trying), glow = hinting && isDrum(c.inst) && p.notes[c.id]?.length ? new Map(drumSpots(doc.v.song, p, c).map(h => [h.t, h])) : null;
  const ch = (f: (x: Channel) => void, k = '') => edit(d => { const x = d.channels.find(x => x.id === c.id); if (x) f(x); }, k), notes = p.notes[c.id] ?? [], [over, drop] = useDrop(d => d.kind === 'inst' || d.kind === 'fx' || d.kind === 'fig' || (d.kind === 'saved' && itemOf(d.id)?.data?.chans === 1), d => { if (d.kind === 'saved') { const i = itemOf(d.id); if (i) void placeSaved(i, c.id).catch(oops); return; } if (d.kind === 'fig') { tryFigure(d.name, c.id); return; } if (d.kind === 'inst') swapInst(c.id, d); else if (d.kind === 'fx') addFx('ch/' + c.id, d.type); ui.set({ ch: c.id }); });
  const melodic = notes.some(n => n.k !== 60 || (n.d > 1.01 && !isDrum(c.inst)) || Math.abs(n.t - Math.round(n.t)) > 0.01), pick = () => ui.set({ ch: c.id }), rename = async () => { const n = await ask('Channel name', c.name, 'Rename'); if (n) ch(x => { x.name = n; }); };
  return <div data-at={'ch:' + c.id} className={`chan ${sel ? 'on' : ''} ${over ? 'over' : ''}`} {...drop} onContextMenu={e => { pick(); openMenu(e, [{ label: 'Sound and effects', run: () => ui.set({ sound: true }) }, { label: 'Rename', run: () => void rename() }, { label: 'Duplicate with its notes', run: () => copyChannel(c.id) }, { label: 'Colour', run: () => openMenu(e, colorMenu(k => ch(x => { x.color = k; }))) }, { label: 'Fill every 2 steps', run: () => fill(c.id, 2) }, { label: 'Fill every 4 steps', run: () => fill(c.id, 4) }, { label: `Cut off by: ${cutName(c.cut)}`, run: () => openMenu(e, [{ text: 'A new hit silences the one before it, as a closed hi-hat does an open one' }, ...[0, -1, 1, 2, 3, 4].map(g => ({ label: (g === (c.cut ?? 0) ? '✓ ' : '') + cutName(g) + (g > 0 ? others(c, g) : ''), run: () => ch(x => { if (g) x.cut = g; else delete x.cut; }) }))]) }, { label: 'Clear in this pattern', run: () => edit(d => { delete d.patterns.find(x => x.id === p.id)!.notes[c.id]; }) }, '-', { label: 'Delete from every pattern', bad: true, run: () => removeChannel(c.id) }]); }}>
    <button className="lamp" aria-label={c.mute ? `Unmute ${c.name}` : `Mute ${c.name}`} title="Click to mute, Shift+click for solo" style={{ borderColor: c.color, background: c.mute ? 'transparent' : c.solo ? 'var(--text)' : c.color }} onClick={e => { if (e.shiftKey) ch(x => { x.solo = !x.solo; }); else ch(x => { x.mute = !x.mute; }); }} />
    <Knob bare d={VOL} v={c.vol} label={c.name + ' volume'} set={v => ch(x => { x.vol = v; }, c.id + 'v')} auto={() => automate(`ch/${c.id}/vol`, c.vol)} color={c.color} /><Knob bare d={PAN} v={c.pan} label={c.name + ' pan'} set={v => ch(x => { x.pan = v; }, c.id + 'p')} auto={() => automate(`ch/${c.id}/pan`, c.pan)} color={c.color} />
    <button className="who" aria-pressed={sel} title={`${c.name}: ${instName(c.inst)}${changed ? ', changed since you saved it' : ''}`} onClick={() => { pick(); void tap(c.id, 60); }} onDoubleClick={() => void rename()}><span className="cut" style={{ display: 'block', fontWeight: 500 }}>{c.name}</span><span className="cut dim" style={{ display: 'block', fontSize: 11 }}>{changed && <span style={{ color: 'var(--violet2)' }}>● </span>}{lost ? <span style={{ color: 'var(--red)' }} title={lost}>sound missing</span> : instName(c.inst)}</span></button>
    {melodic ? <button className="mini" aria-label={`Open the notes of ${c.name}`} data-tip="Show in the piano roll" onClick={() => ui.set({ ch: c.id })}><svg viewBox={`${page * 16} -2 16 28`} preserveAspectRatio="none"><path d={miniPath(p, c.id)} fill={c.color} /></svg></button>
      : <div className="steps">{Array.from({ length: Math.min(16, p.len - page * 16) }, (_, i) => { const t = page * 16 + i, on = notes.some(n => Math.floor(n.t + 0.001) === t); return <button key={i} data-t={t} data-tip={glow?.get(t)?.why} className={((i >> 2) & 1 ? 'alt' : '') + (glow?.has(t) ? ' glow' : '')} aria-label={`${c.name} step ${t + 1}`} aria-pressed={on} style={on ? { background: c.color, borderColor: c.color } : undefined} onPointerDown={e => { if (e.button) return; paint = !on; toggleStep(c.id, t); }} onPointerEnter={e => { if (e.buttons & 1 && paint !== null && paint !== on) toggleStep(c.id, t); }} onClick={e => { if (e.detail === 0) toggleStep(c.id, t); }} />; })}</div>}
  </div>;
});
let paint: boolean | null = null; addEventListener('pointerup', () => { paint = null; });
const fill = (ch: string, by: number) => edit(d => { const p = d.patterns.find(x => x.id === ui.v.pat)!; p.notes[ch] = Array.from({ length: Math.ceil(p.len / by) }, (_, i) => ({ t: i * by, d: 1, k: 60, v: 0.8 })); });

export function Rack() {
  const chans = useSong(s => s.channels), pats = useSong(s => s.patterns), pat = ui.use(u => u.pat), sel = ui.use(u => u.ch), page = ui.use(u => u.page), sound = ui.use(u => u.sound), p = pats.find(x => x.id === pat), el = useRef<HTMLDivElement>(null), [over, drop] = useDrop(d => d.kind === 'inst', d => { if (d.kind === 'inst') addChannel(d); });
  const pages = Math.ceil((p?.len ?? 16) / 16), pg = Math.min(page, pages - 1);
  useEffect(() => { let last = -1; const f = () => { const t = ui.v.playing && heard.kind === 'pattern' && heard.id === ui.v.pat ? Math.floor(live.pos) : -1; if (t === last) return; last = t; for (const b of el.current?.querySelectorAll<HTMLElement>('.steps .hot') ?? []) b.classList.remove('hot'); if (t >= 0) for (const b of el.current?.querySelectorAll<HTMLElement>(`.steps [data-t="${t}"]`) ?? []) b.classList.add('hot'); }; onTick.add(f); return () => { onTick.delete(f); }; }, []);
  if (!p) return null;
  return <section aria-label="Channel rack" className={'rack' + (sound ? '' : ' wide')}><div className="bar"><h2>Channel rack</h2><span className="cut" style={{ color: p.color, fontWeight: 500 }}>{p.name}</span><Figures />{pages > 1 && pages <= 8 && <span className="seg end">{Array.from({ length: pages }, (_, i) => <button key={i} className={'small' + (i === pg ? ' on' : '')} aria-label={`Show bar ${i + 1}`} onClick={() => ui.set({ page: i })}>{i + 1}</button>)}</span>}
    <PatternLength p={p} end={!(pages > 1 && pages <= 8)} /></div>
    <div className="rows" ref={el}><Tip id="rack">Click steps to place hits. Not sure where to start? The sparkles above hold ready beats, basslines and chords.</Tip>{chans.map(c => <Row key={c.id} c={c} p={p} page={pg} sel={c.id === sel} />)}<div className={'drop ' + (over ? 'over' : '')} {...drop}>Drop an instrument or sound here to add a channel</div></div><TryingFigure /></section>;
}
