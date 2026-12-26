// The to-do list: what a game still needs, written down here or asked for by a coding agent. The server calls the entries requests.
import { useState } from 'react';
import { rightIn } from './about.ts';
import { api, type Item, type Req, type Todo } from './api.ts';
import { answerRequest, openSound } from './room.ts';
import { doc, edit, go, itemOf, lib, oops, openSong, projects, putItem, toast, ui } from './store.ts';
import { confirmed, I, Icon, openMenu, useDrop } from './ui.tsx';

const KINDS: Record<string, string> = { music: 'Music', sound: 'Sound effect', ambience: 'Ambience', voice: 'Voice', other: 'Other' }, PRIO: Record<string, string> = { '1': 'High', '0': 'Normal', '-1': 'Low' };
const prio = (r: Req) => r.priority ?? 0, may = (r: Req) => rightIn(r.project) !== 'view';
/** The project the list shows: the one that is open, until another is picked in the list. null: all. */
export const todoFor = (u: typeof ui.v) => (u.todoAt && u.todoAt.while === u.project ? u.todoAt.show : u.project);
/** What is still to do there: the important first, then the oldest. */
export const waiting = (l: Req[], p: string | null) => l.filter(r => r.status === 'open' && (p === null || r.project === p)).sort((a, b) => prio(b) - prio(a) || a.created.localeCompare(b.created));
const swap = (n: Req) => lib.set(l => ({ requests: l.requests.map(x => (x.id === n.id ? n : x)) }));

/** Ticks an entry off with something that was made. What has no project yet goes into the entry's. */
export async function tickOff(r: Req, i: Item) {
  if (r.project && i.project && i.project !== r.project && !(await confirmed(`"${i.name}" belongs to ${i.project}`, `The entry "${r.name}" is for ${r.project}. It can be ticked off with it all the same; "${i.name}" stays in ${i.project}.`, 'Tick it off'))) return;
  if (r.project && !i.project) { if (doc.v.item?.id === i.id) edit(s => { s.project = r.project; }); else putItem(await api.save(i.id, { rev: i.rev, project: r.project })); }
  swap(await api.todo(r.id, { status: 'done', item: i.id })); if (ui.v.answer?.id === r.id) ui.set({ answer: null }); toast(`"${r.name}" is done, with "${i.name}".`);
}
/** For the menu of a library row: the same as dragging the row onto an entry. */
export const tickMenu = (at: { clientX: number; clientY: number }, i: Item) => { const l = waiting(lib.v.requests, null).filter(may).sort((a, b) => +(b.project === i.project) - +(a.project === i.project)); openMenu({ ...at, preventDefault: () => {} }, [{ text: `"${i.name}" ticks off:` }, ...l.slice(0, 30).map(r => ({ label: r.name + (r.project && r.project !== i.project ? ` (${r.project})` : ''), run: () => void tickOff(r, i).catch(oops) }))]); };
export const canTick = (i: Item) => i.kind !== 'inst' && i.kind !== 'preset' && i.kind !== 'pattern' && lib.v.requests.some(r => r.status === 'open' && may(r));

function make(r: Req) { ui.set({ answer: r }); if (r.kind === 'music') go('patterns'); else { go('effects'); answerRequest(r.name, r.project, r.variations); } }
const openIt = (i: Item) => { if (i.kind === 'song') void openSong(i.id).then(() => go('playlist')).catch(oops); else if (i.kind === 'sound') openSound(i); };

/** Writing an entry down, or changing one. */
function Form({ r, project, done }: { r?: Req; project: string; done: () => void }) {
  const [v, set] = useState({ name: r?.name ?? '', note: r?.note ?? '', project: r?.project ?? project, kind: r?.kind ?? 'sound', priority: String(r ? prio(r) : 0), max: r?.max ? String(r.max) : '', variations: r?.variations ? String(r.variations) : '' }), on = (k: keyof typeof v) => (e: { target: { value: string } }) => set(x => ({ ...x, [k]: e.target.value })), all = projects(lib.v.items).filter(p => rightIn(p) !== 'view');
  const save = async () => { const c: Todo = { name: v.name, note: v.note, project: v.project, kind: v.kind, priority: +v.priority, max: Math.max(0, +v.max.replace(',', '.') || 0), variations: Math.max(0, Math.round(+v.variations) || 0) }; if (r) swap(await api.todo(r.id, c)); else { const n = await api.addTodo(c); lib.set(l => ({ requests: [n, ...l.requests] })); const shown = todoFor(ui.v); if (shown !== null && shown !== n.project) ui.set({ todoAt: { while: ui.v.project, show: n.project } }); } done(); };
  return <form className="todo-form" aria-label={r ? `Change ${r.name}` : 'New entry'} onSubmit={e => { e.preventDefault(); if (v.name.trim()) void save().catch(oops); }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); done(); } }}>
    <input autoFocus aria-label="What is needed" placeholder="What is needed?" maxLength={120} value={v.name} onChange={on('name')} /><textarea aria-label="Note" placeholder="Note: mood, where it plays, what it should sound like" rows={3} maxLength={2000} value={v.note} onChange={on('note')} />
    <div className="two"><label>Kind<select value={v.kind} onChange={on('kind')}>{Object.entries(KINDS).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label><label>Priority<select value={v.priority} onChange={on('priority')}>{['1', '0', '-1'].map(k => <option key={k} value={k}>{PRIO[k]}</option>)}</select></label></div>
    <label>Project<select value={v.project} onChange={on('project')}><option value="">No project</option>{[...new Set([...all, v.project])].filter(Boolean).map(p => <option key={p}>{p}</option>)}</select></label>
    <details open={!!(r?.max || r?.variations)}><summary>Length and variations</summary><div className="two"><label>At most, seconds<input inputMode="decimal" value={v.max} onChange={on('max')} /></label><label>Variations<input inputMode="numeric" value={v.variations} onChange={on('variations')} /></label></div></details>
    <div className="row"><button className="main" disabled={!v.name.trim()}>{r ? 'Save' : 'Add'}</button><button type="button" className="ghost" onClick={done}>Cancel</button></div></form>;
}

function Entry({ r, sel }: { r: Req; sel?: Item }) {
  const [form, setForm] = useState(false), can = may(r), at = `"${r.name}"`, [over, drop] = useDrop(d => can && d.kind === 'item', d => { const i = d.kind === 'item' && itemOf(d.id); if (i) void tickOff(r, i).catch(oops); });
  if (form) return <article><Form r={r} project={r.project} done={() => setForm(false)} /></article>;
  const set = (c: Todo) => void api.todo(r.id, c).then(swap).catch(oops);
  const more = (e: React.MouseEvent) => openMenu(e, [{ label: 'Change', run: () => setForm(true) }, ...(sel ? [{ label: `Tick off with "${sel.name}"`, run: () => void tickOff(r, sel).catch(oops) }] : []), '-', ...['1', '0', '-1'].filter(k => +k !== prio(r)).map(k => ({ label: `${PRIO[k]} priority`, run: () => set({ priority: +k }) })), '-', ...(r.from ? [{ label: 'Dismiss', run: () => set({ status: 'declined' }) }] : []), { label: 'Delete', bad: true, run: () => remove(r) }]);
  return <article className={'todo' + (over ? ' over' : '') + (prio(r) > 0 ? ' high' : '')} aria-label={r.name} onContextMenu={can ? more : undefined} {...drop}><div className="row" style={{ alignItems: 'flex-start', gap: 8 }}><input type="checkbox" aria-label={`Done: ${r.name}`} data-tip="Tick it off" checked={false} disabled={!can} onChange={() => set({ status: 'done' })} /><h2 className="sel-text grow">{r.name}</h2>{prio(r) !== 0 && <span className={'prio' + (prio(r) > 0 ? ' high' : '')}>{PRIO[prio(r)]}</span>}{can && <button className="x" aria-label={`More for ${at}`} data-tip="More" onClick={more}><Icon p={I.more!} /></button>}</div>
    {r.note && <p className="dim sel-text note">{r.note}</p>}<p className="sm dim">{[KINDS[r.kind] ?? 'Sound effect', r.project, r.max ? `at most ${r.max} s` : '', r.variations ? `${r.variations} variations` : '', r.from && `from ${r.from}`].filter(Boolean).join(' · ')}</p>{can && <div className="row"><button className="small" onClick={() => make(r)}>{r.kind === 'music' ? 'Start making it' : 'Make it'}</button>{sel && <button className="small ghost cut" data-tip={`Tick off with "${sel.name}"`} onClick={() => void tickOff(r, sel).catch(oops)}>Tick off with selected</button>}</div>}</article>;
}
const remove = (r: Req) => void confirmed(`Delete "${r.name}"?`, 'The entry is gone for good. A sound it was ticked off with stays.', 'Delete').then(async y => { if (!y) return; await api.dropTodo(r.id); lib.set(l => ({ requests: l.requests.filter(x => x.id !== r.id) })); }).catch(oops);

export function TodoPanel({ sel }: { sel?: Item }) {
  const { requests, items } = lib.use(l => l), show = ui.use(todoFor), own = ui.use(u => u.project), [add, setAdd] = useState(false), open = waiting(requests, show), past = requests.filter(r => r.status !== 'open' && (show === null || r.project === show)).sort((a, b) => (b.updated ?? b.created).localeCompare(a.updated ?? a.created)), others = waiting(requests, null).length - open.length, names = [...new Set([...projects(items), ...requests.map(r => r.project), show ?? ''])].filter(Boolean).sort((a, b) => a.localeCompare(b));
  return <section aria-label="To do" className="pane" style={{ width: 300, flex: 'none', background: 'var(--base)', border: 0, borderLeft: '1px solid var(--line)' }}><div className="row"><h2 className="grow">To do</h2><button className={'small' + (add ? ' on' : '')} aria-expanded={add} onClick={() => setAdd(!add)}>Add</button></div>
    <select aria-label="Show entries of" style={{ width: '100%', margin: '10px 0 2px' }} value={show === null ? '*' : '=' + show} onChange={e => ui.set({ todoAt: { while: own, show: e.target.value === '*' ? null : e.target.value.slice(1) } })}><option value="*">All projects</option>{names.map(p => <option key={p} value={'=' + p}>{p}</option>)}<option value="=">No project</option></select>
    {add && <article><Form project={show ?? ''} done={() => setAdd(false)} /></article>}{open.map(r => <Entry key={r.id} r={r} sel={sel} />)}
    {!open.length && !add && <p className="dim" style={{ marginTop: 12 }}>Nothing to do here. Write down what your game still needs; coding agents can ask for sounds here too.</p>}{open.length > 0 && !sel && <p className="dim sm" style={{ marginTop: 10 }}>Drag a sound or a song onto an entry to tick it off.</p>}{others > 0 && <button className="small ghost" style={{ marginTop: 8 }} onClick={() => ui.set({ todoAt: { while: own, show: null } })}>{others} more in other projects</button>}
    {past.length > 0 && <details className="todo-past"><summary>Finished ({past.length})</summary>{past.slice(0, 200).map(r => { const i = r.item ? items.find(x => x.id === r.item) : undefined; return <div key={r.id} className="row"><div className="grow" style={{ minWidth: 0 }}><p className="cut">{r.name}</p><p className="dim sm cut">{r.status === 'declined' ? 'Dismissed' : i ? <button className="link" onClick={() => openIt(i)}>{i.name}</button> : r.item ? 'The sound was deleted' : 'Done'}</p></div>{may(r) && <button className="x" aria-label={`More for "${r.name}"`} data-tip="More" onClick={e => openMenu(e, [{ label: 'Open again', run: () => void api.todo(r.id, { status: 'open' }).then(swap).catch(oops) }, { label: 'Delete', bad: true, run: () => remove(r) }])}><Icon p={I.more!} /></button>}</div>; })}</details>}</section>;
}
