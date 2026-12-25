// The project picker in the top bar, and older versions of the open song.
import { useEffect, useState } from 'react';
import { diff } from '../../engine/ops.ts';
import { migrate } from '../../engine/song.ts';
import type { Song } from '../../engine/types.ts';
import { about, learn, rightIn } from './about.ts';
import { shareProject } from './account.tsx';
import { api, type Item } from './api.ts';
import { doc, edit, lib, oops, openSong, projects, refresh, saveNow, setPref, toast, ui } from './store.ts';
import { ask, Dialog, I, Icon, Pop } from './ui.tsx';

export const projectName = (p: string | null) => (p === null ? 'All projects' : p || 'No project');
/** Songs, sounds and the library show only this project from here on. Its latest song opens, unless one of it is open already. */
export function chooseProject(p: string | null) {
  ui.set({ project: p }); if (p === null || doc.v.song.project === p) return;
  const s = lib.v.items.filter(i => i.kind === 'song' && !i.deleted && i.project === p).sort((a, b) => b.updated.localeCompare(a.updated))[0]; if (s) void openSong(s.id).catch(oops);
}
async function newProject() { const n = (await ask('Name of the new project', '', 'Create'))?.slice(0, 80); if (!n) return; if (!projects(lib.v.items).includes(n)) setPref('projects', [...(lib.v.prefs.projects ?? []), n]); chooseProject(n); toast(`New songs and sounds go into "${n}" now.`); }
async function rename(from: string) {
  const to = (await ask(`New name for "${from}"`, from, 'Rename'))?.slice(0, 80); if (!to || to === from) return; if (projects(lib.v.items).includes(to)) { toast(`There is already a project called "${to}".`, true); return; }
  await saveNow(); await api.renameProject(from, to); const l = lib.v.prefs.projects ?? []; if (l.includes(from)) setPref('projects', l.map(x => (x === from ? to : x))); ui.set({ project: to }); await refresh(); await learn(); toast('Renamed. Games and agents that fetch sounds by project need the new name.');
}
const count = (n: number, what: string) => (n ? `${n} ${what}${n === 1 ? '' : 's'}` : '');
export function ProjectPicker() {
  const p = ui.use(u => u.project), items = lib.use(l => l.items); lib.use(l => l.prefs); const live = items.filter(i => !i.deleted), of = (x: string | null, f: (i: Item) => boolean) => live.filter(i => (x === null || i.project === x) && f(i)).length;
  return <Pop tip="Choose a project" i={I.folder} label={<span className="row" style={{ gap: 6 }}><Icon p={I.folder} /><span className="cut project-name">{projectName(p)}</span></span>}>{close => <div className="col projects" style={{ width: 320, gap: 2 }}><h2>Projects</h2><div className="col" style={{ gap: 2, maxHeight: '50vh', overflow: 'auto' }}>
    {[null, ...projects(items), ...(p === '' || live.some(i => i.kind === 'song' && !i.project) ? [''] : [])].map(x => <button key={String(x)} className={'row' + (x === p ? ' on' : '')} aria-pressed={x === p} style={{ justifyContent: 'space-between' }} onClick={() => { close(); chooseProject(x); }}><span className="cut">{projectName(x)}</span><span className="dim sm" style={{ flex: 'none' }}>{[x && rightIn(x) === 'view' && 'to look at', x && rightIn(x) === 'edit' && 'shared', count(of(x, i => i.kind === 'song'), 'song'), count(of(x, i => i.kind === 'sound' || i.kind === 'sample'), 'sound')].filter(Boolean).join(', ') || 'empty'}</span></button>)}</div><hr />
    <button onClick={() => { close(); void newProject().catch(oops); }}>New project</button>{p && rightIn(p) === 'own' && <>{about.v.v.mode === 'server' && <button onClick={() => { close(); shareProject(p); }}>Share {p}</button>}<button onClick={() => { close(); void rename(p).catch(oops); }}>Rename {p}</button></>}</div>}</Pop>;
}

const when = (t: number) => new Date(t).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** Fragor keeps the song as it was before each stretch of work. Bringing one back is an edit like any other. */
export function Versions() {
  const open = ui.use(u => u.versions), item = doc.use(d => d.item), [l, setL] = useState<number[] | null>(null), close = () => ui.set({ versions: false });
  useEffect(() => { if (!open || !item) return; setL(null); api.versions(item.id).then(v => setL(v.reverse())).catch(oops); }, [open, item?.id]); if (!open || !item) return null;
  const bring = async (at: number) => {
    await saveNow(); await api.keepVersion(item.id); const old = migrate(await api.version(item.id, at) as Song), { name, project } = doc.v.song, now: Song = { ...old, name, project }; close(); if (!diff(doc.v.song, now).length) { toast('That version is the same as the song now.'); return; }
    edit(s => { for (const k of Object.keys(s) as (keyof Song)[]) if (!(k in now)) delete s[k]; Object.assign(s, now); }); toast(`The song is as it was on ${when(at)}. Undo takes you back.`);
  };
  return <Dialog title="Older versions" close={close}><p className="dim">Fragor keeps "{item.name}" as it was before each stretch of work, up to 20 times.</p>{l && !l.length && <p>There is none yet. The first one is kept when you change the song.</p>}<ul className="versions">{l?.map(t => <li key={t} className="row"><span className="grow">{when(t)}</span><button className="small" onClick={() => void bring(t).catch(oops)}>Bring back</button></li>)}</ul></Dialog>;
}
