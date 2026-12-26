import { useState } from 'react';
import { INST } from '../../engine/defs.ts';
import { playMake } from '../../engine/maker.ts';
import { COLORS, inst } from '../../engine/song.ts';
import type { Channel, InstType } from '../../engine/types.ts';
import { instName, savedOf, shake, swapInst } from './actions.ts';
import { visiting } from './about.ts';
import { api, type Item } from './api.ts';
import { openMaker } from './bench.ts';
import { hear, multis, samples, tap } from './audio.ts';
import { Ends, FxChain, InstKnobs } from './fxchain.tsx';
import { itemSound } from './sidebar.tsx';
import { Slices } from './slices.tsx';
import { doc, edit, lib, oops, putItem, toast, ui, useSong } from './store.ts';
import { Dialog, I, IB, Icon, openMenu } from './ui.tsx';

const dataOf = (c: Channel, color = c.color) => { const { label: _, ...i } = c.inst; return { inst: i, fx: c.fx, color }; };
/** Channels that hold this saved instrument know it by its name from now on. */
const link = (ch: string, i: Item) => edit(d => { const c = d.channels.find(x => x.id === ch); if (c) { c.from = i.id; c.inst.label = i.name; } });
const update = (c: Channel, i: Item) => api.save(i.id, { rev: i.rev, data: dataOf(c, i.data?.color) }).then(n => { putItem(n); toast(`"${n.name}" now sounds like ${c.name}. Other songs keep the sound they have.`); }).catch(oops);

function SaveDialog({ c, close }: { c: Channel; close: () => void }) {
  const [name, setName] = useState(savedOf(c)?.item.name ?? c.name), [tags, setTags] = useState((savedOf(c)?.item.tags ?? []).join(', ')), [color, setColor] = useState(c.color), [busy, setBusy] = useState(false), same = lib.v.items.find(i => i.kind === 'preset' && !i.deleted && i.name.toLowerCase() === name.trim().toLowerCase());
  const go = async () => { setBusy(true); try { const body = { name, tags: tags.split(','), data: dataOf(c, color) }, i = same ? await api.save(same.id, { ...body, rev: same.rev }) : await api.create({ ...body, kind: 'preset' }); putItem(i); link(c.id, i); toast(`"${i.name}" is under My instruments, in every song and on every computer.`); close(); } catch (e) { oops(e); setBusy(false); } };
  return <Dialog title="Save as my instrument" close={close}><form className="col" onSubmit={e => { e.preventDefault(); if (name.trim() && !busy) void go(); }}><p className="dim">Keeps the sound, every knob{c.fx.length ? ` and its ${c.fx.length === 1 ? 'effect' : c.fx.length + ' effects'}` : ''}.</p><label className="col" style={{ alignItems: 'stretch', gap: 4 }}>Name<input autoFocus value={name} maxLength={120} onFocus={e => e.target.select()} onChange={e => setName(e.target.value)} /></label><label className="col" style={{ alignItems: 'stretch', gap: 4 }}>Tags, with commas<input value={tags} placeholder="bass, dark" onChange={e => setTags(e.target.value)} /></label>
    <div className="row" role="group" aria-label="Colour" style={{ gap: 4 }}>{COLORS.map((k, i) => <button type="button" key={k} aria-label={`Colour ${i + 1}`} aria-pressed={k === color} style={{ width: 28, height: 28, padding: 0, background: k, borderColor: k === color ? 'var(--text)' : k, outline: k === color ? '1px solid var(--text)' : 0 }} onClick={() => setColor(k)} />)}</div>{same && <p>You already have "{same.name}". This replaces it.</p>}
    <div className="row end"><button type="button" className="ghost" onClick={close}>Cancel</button><button className="main" disabled={!name.trim() || busy}>{same ? 'Replace' : 'Save'}</button></div></form></Dialog>;
}

/** Plays a channel's sound soft, middle and hard, about where its notes are. */
function strengths(id: string) { const s = doc.v.song, c = s.channels.find(x => x.id === id), l = s.patterns.flatMap(p => p.notes[id] ?? []).map(n => n.k).sort((a, b) => a - b); if (c) void hear(playMake({ inst: c.inst, fx: c.fx.filter(f => f.type !== 'duck') }, 'Soft, middle, hard', { samples, multis }, l[l.length >> 1] ?? 60)); }
/** The chosen channel: its instrument, every knob and its own effects. */
export function Sound() {
  const open = ui.use(u => u.sound), id = ui.use(u => u.ch), c = useSong(s => s.channels.find(x => x.id === id)), items = lib.use(l => l.items), [saving, setSaving] = useState(false); if (!c) return null; if (!open) return <button className="sound shut" aria-label="Sound and effects of this channel" data-tip={`Shape the sound of ${c.name} and add effects`} onClick={() => ui.set({ sound: true })}><Icon p={I.left} s={12} /><span>Sound</span></button>; const t = INST[c.inst.type], from = savedOf(c), rec = c.inst.type === 'multi' || c.inst.type === 'sample', lib2 = items.filter(i => !i.deleted && i.files.length && (c.inst.type === 'multi' ? i.kind === 'inst' : i.kind === 'sample' || i.kind === 'sound'));
  return <section data-at="sound" aria-label="Channel sound" className="sound fold"><div className="bar"><h2 className="cut" style={{ color: c.color, maxWidth: 160 }}>{c.name}</h2><select aria-label="Kind of instrument" data-tip={t.about} value={c.inst.type} onChange={e => { const v = e.target.value as InstType; swapInst(c.id, { name: INST[v].name, inst: inst(v) }); }}>{Object.entries(INST).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}</select>{rec && <button className="small cut" style={{ maxWidth: 200 }} onClick={e => openMenu(e, lib2.length ? lib2.map(i => ({ label: i.name, run: () => swapInst(c.id, itemSound(i)) })) : [{ text: 'Nothing here yet: add samples or a SoundFont from the browser panel.' }])}>{c.inst.sample ? instName(c.inst) : 'Choose a sound'}</button>}
    <IB i={I.ear} tip="Hear it" run={() => void tap(c.id, 60, 0.8, undefined, 500)} />{!rec && <IB i={I.dice!} tip="Random sound of this kind" run={() => shake(c.id, true)} />}<IB i={I.nudge!} tip="Nudge every knob a little" run={() => shake(c.id, false)} />{!!c.inst.more?.length && <span className="dim sm">{c.inst.more.length + 1} layers</span>}{!visiting() && <IB i={I.bench} tip="Open in the Instruments room: layers, sliders and nine relatives of this sound" run={() => openMaker({ name: c.name, inst: c.inst, fx: c.fx }, from?.item, c.id)} />}<IB i={I.save!} tip="Save as my instrument" run={() => setSaving(true)} />
    {from && <button className="chip end" style={{ maxWidth: 220 }} data-tip={from.changed ? 'Changed since you saved it' : 'One of your instruments, as saved'} onClick={e => openMenu(e, [{ label: `Save the changes to "${from.item.name}"`, off: !from.changed, run: () => void update(c, from.item) }, { label: 'Put the saved sound back', off: !from.changed, run: () => swapInst(c.id, itemSound(from.item)) }, { label: 'Save as a new instrument', run: () => setSaving(true) }])}><span className="cut">{from.item.name}</span>{from.changed && <span style={{ color: 'var(--violet2)' }}>changed</span>}</button>}<IB cls={from ? '' : 'end'} i={I.right} tip="Fold the sound away" run={() => ui.set({ sound: false })} /></div>
    <div className="body col" style={{ gap: 12 }}><div className="row wrap" style={{ alignItems: 'flex-start', gap: 4 }}><InstKnobs i={c.inst} at={`ch/${c.id}/p`} color={c.color} set={(f, k) => edit(d => f(d.channels.find(x => x.id === c.id)!.inst), c.id + k)} /></div><div className="row"><Ends i={c.inst} change={f => edit(d => { const x = d.channels.find(y => y.id === c.id)!; x.inst = f(c.inst); })} hear={() => strengths(c.id)} /></div>{c.inst.type === 'sample' && <Slices c={c} />}<h3>Effects on this channel</h3><FxChain at={'ch/' + c.id} /></div>{saving && <SaveDialog c={c} close={() => setSaving(false)} />}</section>;
}
