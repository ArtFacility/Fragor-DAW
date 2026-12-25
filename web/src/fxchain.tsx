import { FX, INST, type Def } from '../../engine/defs.ts';
import type { Fx, FxType } from '../../engine/types.ts';
import { addFx, automate, chainOf } from './actions.ts';
import { doc, edit, useSong } from './store.ts';
import { dragProps, I, Icon, Knob, openMenu, useDrop } from './ui.tsx';

export const FX_TYPES = Object.keys(FX) as FxType[];
/** Effects that make sense outside a song. */
const ALONE = FX_TYPES.filter(t => t !== 'duck');
export function Knobs({ defs, p, at, color, set }: { defs: Def[]; p: Record<string, number>; at: string; color?: string; set: (k: string, v: number) => void }) { return <>{defs.map(d => <Knob key={d.k} d={d} v={p[d.k] ?? d.def} size={34} {...(color ? { color } : {})} set={v => set(d.k, v)} auto={at ? () => automate(`${at}/${d.k}`, p[d.k] ?? d.def) : undefined} />)}</>; }
/** Changes a list of effects; edits with the same key are one step of undo. */
type Change = (f: (l: Fx[]) => Fx[], key?: string) => void;
function One({ f, at, change }: { f: Fx; at: string; change: Change }) {
  const ch = (c: Partial<Fx>, k = '') => change(l => l.map(x => (x.id === f.id ? { ...x, ...c } : x)), k), [over, drop] = useDrop(d => d.kind === 'fxmove' && d.id !== f.id, d => change(l => { const n = [...l], a = n.findIndex(x => x.id === (d as { id: string }).id), b = n.findIndex(x => x.id === f.id); if (a >= 0) n.splice(b, 0, ...n.splice(a, 1)); return n; }));
  return <div className={`fx ${f.on ? '' : 'off'} ${over ? 'over' : ''}`} {...drop}><header {...dragProps({ kind: 'fxmove', id: f.id })}><input type="checkbox" checked={f.on} aria-label={`${FX[f.type].name} on`} onChange={() => ch({ on: !f.on })} />{FX[f.type].name}<button className="x end" aria-label={`Remove ${FX[f.type].name}`} onClick={() => change(l => l.filter(x => x.id !== f.id))}><Icon p={I.x} /></button></header>
    {f.type === 'duck' && <Source f={f} set={src => ch({ src })} />}<div className="ks"><Knobs defs={FX[f.type].defs} p={f.p} at={at && `${at}/fx/${f.id}`} set={(k, v) => change(l => l.map(x => (x.id === f.id ? { ...x, p: { ...x.p, [k]: v } } : x)), `${at}/${f.id}/${k}`)} /></div></div>;
}
function Source({ f, set }: { f: Fx; set: (id: string) => void }) { const chans = useSong(s => s.channels), there = chans.some(c => c.id === f.src); return <label className="sm" style={{ padding: '6px 8px 0' }}>Dips when<select aria-label="Dips when this channel plays" value={there ? f.src : ''} onChange={e => set(e.target.value)}>{!there && <option value="">choose a channel</option>}{chans.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>plays</label>; }
/** A row of effects: drag their titles to reorder, drop new ones from the browser. at: where they live in the song, if they do. */
export function FxRow({ list, change, add, at = '', what = 'Add or drop an effect' }: { list: Fx[]; change: Change; add: (t: FxType) => void; at?: string; what?: string }) {
  const [over, drop] = useDrop(d => d.kind === 'fx', d => add((d as { type: FxType }).type));
  return <div className="row" style={{ alignItems: 'stretch', overflowX: 'auto', paddingBottom: 6 }} {...drop}>{list.map(f => <One key={f.id} f={f} at={at} change={change} />)}<button className={over ? 'over' : ''} style={{ height: 'auto', minHeight: 70, borderStyle: 'dashed', whiteSpace: 'normal', width: 110, flex: 'none' }} onClick={e => openMenu(e, (at ? FX_TYPES : ALONE).map(t => ({ label: FX[t].name, run: () => add(t) })))}>{what}</button></div>;
}
export function FxChain({ at }: { at: string }) {
  const l = useSong(s => chainOf(s, at)?.fx); if (!l) return null;
  return <FxRow list={l} at={at} add={t => addFx(at, t)} change={(f, k) => edit(d => { const c = chainOf(d, at)!, old = new Set(c.fx.map(x => x.id)); c.fx = f(chainOf(doc.v.song, at)!.fx); for (const x of c.fx) old.delete(x.id); if (old.size) d.autos = d.autos.filter(a => ![...old].some(id => a.target.startsWith(`${at}/fx/${id}/`))); }, k)} />;
}
export { INST };
