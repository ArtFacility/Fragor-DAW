// The logo at the top left and what it opens: the version, where Fragor comes from, what is new, and whether there is a newer one.
import { useEffect, type ReactNode } from 'react';
import { about } from './about.ts';
import { oops, Store, ui } from './store.ts';
import { Dialog, I, Icon } from './ui.tsx';

const NOTES = Object.entries(import.meta.glob<string>('../../docs/releases/*.md', { query: '?raw', import: 'default', eager: true })).map(([p, text]) => ({ v: p.split('/').at(-1)!.slice(0, -3), text })).sort((a, b) => b.v.localeCompare(a.v, 'en', { numeric: true })), HOME = 'https://github.com/ArtFacility/Fragor-DAW';
interface News { on: boolean; release?: { version: string; notes: string }; skipped?: boolean }
const news = new Store<{ v: News | null }>({ v: null });
async function ask(body?: { on?: boolean; skip?: string }) { const r = await fetch('api/update', body ? { method: 'PUT', body: JSON.stringify(body) } : {}); if (!r.ok) throw new Error('Fragor did not answer. Is it still running?'); news.set({ v: await r.json() as News }); }
const open = async (what: 'release' | 'source' | 'bugs') => { const r = await fetch('api/open/' + what, { method: 'POST' }); if (!r.ok) throw new Error((await r.json().catch(() => ({})) as { error?: string }).error ?? 'No browser opened.'); };

/** Release notes as text with headings, lists, bold and code. Nothing in them can become anything else: what comes from outside is only ever text. */
export function Notes({ text }: { text: string }) {
  const bits = (s: string): ReactNode[] => s.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((x, i) => (x.startsWith('**') && x.length > 4 ? <strong key={i}>{x.slice(2, -2)}</strong> : x[0] === '`' && x.length > 2 ? <code key={i}>{x.slice(1, -1)}</code> : x.replace(/\[([^\]]+)\]\((?:[^()]|\([^()]*\))*\)/g, '$1'))), out: ReactNode[] = []; let list: ReactNode[] = []; const flush = () => { if (list.length) out.push(<ul key={'l' + out.length}>{list}</ul>); list = []; };
  for (const [i, l] of text.split(/\r?\n/).entries()) { const h = /^#{1,6}\s+(.*)/.exec(l), li = /^\s*[-*]\s+(.*)/.exec(l); if (li) { list.push(<li key={i}>{bits(li[1]!)}</li>); continue; } flush(); if (h) out.push(<h3 key={i}>{bits(h[1]!)}</h3>); else if (l.trim()) out.push(<p key={i}>{bits(l)}</p>); } flush(); return <div className="notes sel-text">{out}</div>;
}
export function Logo() {
  const app = about.use(a => a.v.mode === 'app'), n = news.use(x => x.v), fresh = !!n?.release && !n.skipped;
  useEffect(() => { if (!app) return; const f = () => { void ask().catch(() => {}); }; f(); const a = setTimeout(f, 9500), b = setInterval(f, 36e5); return () => { clearTimeout(a); clearInterval(b); }; }, [app]);
  return <h1><button className="logo" aria-label={fresh ? `Fragor. Version ${n!.release!.version} is out` : 'Fragor'} data-tip={fresh ? 'A new version is out' : 'About Fragor, and what is new'} onClick={() => ui.set({ about: true })}><img src="icon.svg" alt="" width="34" height="34" />{fresh && <i className="newdot" />}</button></h1>;
}
export function AboutBox() {
  const on = ui.use(u => u.about), a = about.use(x => x.v), n = news.use(x => x.v), app = a.mode === 'app', r = n?.release; if (!on) return null; const run = (p: Promise<void>) => void p.catch(oops), link = (what: 'source' | 'bugs', name: string) => (app ? <button className="link" onClick={() => run(open(what))}>{name}</button> : <a href={HOME + (what === 'bugs' ? '/issues' : '')} target="_blank" rel="noreferrer">{name}</a>);
  return <Dialog title="About Fragor" close={() => ui.set({ about: false })}><div className="aboutbox"><div className="row" style={{ gap: 18, alignItems: 'center' }}><img src="icon.svg" alt="" width="96" height="96" /><div className="col" style={{ gap: 5 }}><strong style={{ fontSize: 20 }}>Fragor</strong><span className="dim">{/^v?\d+\.\d+(\.\d+)?$/.test(a.version) ? `Version ${a.version.replace(/^v/, '')}` : `Built from the source${a.version && a.version !== 'dev' ? ` (${a.version})` : ''}`}</span><span className="row wrap sm" style={{ gap: 12 }}>{link('source', 'Source')}{link('bugs', 'Report a bug')}<a href="licences.txt" target="_blank" rel="noreferrer">Apache 2.0, and what it is built on</a></span></div></div>
    {r && <section className="update"><div className="row wrap"><strong className="grow">Version {r.version.replace(/^v/, '')} is out</strong><button className="main" onClick={() => run(open('release'))}><span className="row" style={{ gap: 6 }}><Icon p={I.send} />Update available</span></button>{n!.skipped ? <span className="dim sm">skipped</span> : <button onClick={() => run(ask({ skip: r.version }))}>Skip this version</button>}</div><p className="sm dim">Opens the download page in your browser. Close Fragor before you replace its file. Your library stays where it is.</p><Notes text={r.notes} /></section>}
    {app && n && <div className="col" style={{ gap: 3 }}><label className="row"><input type="checkbox" checked={n.on} onChange={e => run(ask({ on: e.target.checked }))} />Look for new versions once a day</label><p className="sm dim">This asks GitHub, and tells it nothing about you or your songs.</p></div>}
    {NOTES.map((x, i) => <details key={x.v} open={!i && !r}><summary>What is new in {x.v}</summary><Notes text={x.text} /></details>)}<div className="row end"><button onClick={() => ui.set({ about: false })}>Close</button></div></div></Dialog>;
}
