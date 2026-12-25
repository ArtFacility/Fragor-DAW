// Plugins of this computer (CLAP and VST3), in the app only. A plugin is opened beside Fragor, shaped, and recorded key by key into an instrument that plays everywhere without it.
import { useEffect, useRef, useState } from 'react';
import { capture, keysOf, RATE, releaseOf, stereo, type Plan, type Take } from '../../engine/capture.ts';
import { loudest } from '../../engine/loud.ts';
import { PHRASES } from '../../engine/maker.ts';
import { packMulti } from '../../engine/sf2.ts';
import type { Sample } from '../../engine/types.ts';
import { about } from './about.ts';
import { addChannel } from './actions.ts';
import { api, fileUrl, type Item } from './api.ts';
import { hear, tap } from './audio.ts';
import { itemSound } from './shelves.ts';
import { itemOf, putItem, toast, ui } from './store.ts';
import { Dialog, I, IB, keyName } from './ui.tsx';

interface Found { key: string; id: string; name: string; vendor: string; version: string; features: string[] }
interface Knob { id: number; name: string; group: string; min: number; max: number; def: number; value: number; text: string; steps?: boolean }
interface Now { window?: boolean; shown?: boolean; changed?: number; params?: Knob[]; text?: string; busy?: boolean; gone?: boolean; why?: string }
interface List { plugins: Found[]; problems: { file: string; why: string }[]; folders: string[] }
/** What an item remembers of the plugin it was recorded from. The sound itself, in the plugin's own words, is in the file. */
export interface FromPlugin { key: string; name: string; vendor: string; plan: Plan }
export const canPlug = () => about.v.v.mode === 'app';

async function ask(path: string, body?: unknown): Promise<Response> {
  let r: Response; try { r = await fetch('api/plugins' + path, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }); } catch { throw new Error('Fragor cannot be reached.'); }
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `The answer was ${r.status}.`); return r;
}
const say = async <T,>(path: string, body?: unknown): Promise<T> => (await ask(path, body)).json();
const b64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
const play = async (notes: { t: number; d: number; k: number; v: number }[], secs: number, bpm = 120) => stereo(new Float32Array(await (await ask('/render', { notes, secs, rate: RATE, bpm })).arrayBuffer()), RATE);

/** The state of the plugin that a recorded instrument was made with. */
async function stateOf(i: Item): Promise<string> { const f = i.files.find(x => x.name.endsWith('.frgi')); if (!f) return ''; const b = await (await fetch(fileUrl(i, f))).arrayBuffer(), n = new DataView(b).getUint32(4, true); return (JSON.parse(new TextDecoder().decode(new Uint8Array(b, 8, n))) as { plugin?: string }).plugin ?? ''; }

const RANGES: [string, Partial<Plan>][] = [['Bass, C1 to C4', { lo: 24, hi: 60, step: 4, kit: false }], ['Most instruments, C2 to C7', { lo: 36, hi: 96, step: 4, kit: false }], ['The whole keyboard, A0 to C8', { lo: 21, hi: 108, step: 3, kit: false }], ['A drum kit: every key by itself', { lo: 35, hi: 82, step: 1, kit: true, hold: 0.2, tail: 3 }]];
const PLAN: Plan = { lo: 36, hi: 96, step: 4, hold: 3, tail: 1, vels: [0.8] };
/** The window. item: a recorded instrument whose plugin is opened again. */
export function PluginHost() { const p = ui.use(u => u.plugins); return p === null || !canPlug() ? null : <Plugins again={p} />; }
function Plugins({ again }: { again: string }) {
  const item = itemOf(again), was = item?.data?.plugin as FromPlugin | undefined, [list, setList] = useState<List | null>(null), [open, setOpen] = useState<Found | null>(null), [q, setQ] = useState(''), [all, setAll] = useState(false), [busy, setBusy] = useState(''), [err, setErr] = useState('');
  const load = () => { setList(null); setErr(''); say<List>('').then(l => { setList(l); if (was) { const f = l.plugins.find(x => x.key === was.key); if (f) setOpen(f); else setErr(`${was.name} is not on this computer. The instrument still plays; only changing it needs the plugin.`); } }).catch(e => setErr(e.message)); };
  useEffect(load, []); const close = () => { if (busy) return; void ask('/close', {}).catch(() => {}); ui.set({ plugins: null }); };
  const shown = (list?.plugins ?? []).filter(p => (all || p.features.includes('instrument') || !p.features.length) && `${p.name} ${p.vendor} ${p.features.join(' ')}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name));
  return <Dialog title={open ? open.name : 'Plugins on this computer'} close={close}>{open ? <Shape key={open.key} p={open} item={item && was ? item : undefined} busy={busy} setBusy={setBusy} back={() => { void ask('/close', {}).catch(() => {}); ui.set({ plugins: '' }); setOpen(null); }} close={close} /> : <div className="col">{err && <p className="bad-text" role="alert">{err}</p>}{!list && !err ? <p role="status">Looking for plugins. The first time takes a moment, because each one is opened once.</p> : list && <>
    <div className="row"><input type="search" className="grow" aria-label="Search plugins" placeholder="Search" value={q} onChange={e => setQ(e.target.value)} /><button onClick={load}>Look again</button></div>
    <div className="pluglist">{shown.map(p => <button key={p.key} className="plug" onClick={() => setOpen(p)}><strong>{p.name}</strong><span className="dim sm">{[p.key.slice(0, 4).toUpperCase(), p.vendor, p.features.filter(f => f !== 'instrument' && f !== 'stereo').slice(0, 4).join(', ')].filter(Boolean).join(' · ')}</span></button>)}{!shown.length && <p className="dim">{list.plugins.length ? 'None that fits.' : 'No plugins were found.'}</p>}</div>
    {list.plugins.some(p => !p.features.includes('instrument') && p.features.length) && <label className="row"><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} />Also those that say they are no instruments</label>}
    {!!list.problems.length && <details className="sm"><summary>{list.problems.length === 1 ? '1 file could not be opened' : `${list.problems.length} files could not be opened`}</summary>{list.problems.map(x => <p key={x.file} className="dim">{x.file}: {x.why}</p>)}</details>}
    <details className="sm"><summary>Where Fragor looks</summary>{list.folders.map(f => <p key={f} className="mono dim sel-text">{f}</p>)}</details><p className="dim sm">Instruments in the CLAP and VST3 formats; where a synth offers both, either will do. A plugin runs beside Fragor, so if it crashes, your song is safe.</p></>}</div>}</Dialog>;
}

function Shape({ p, item, busy, setBusy, back, close }: { p: Found; item: Item | undefined; busy: string; setBusy: (s: string) => void; back: () => void; close: () => void }) {
  const was = item?.data?.plugin as FromPlugin | undefined, [now, setNow] = useState<Now | null>(null), [knobs, setKnobs] = useState<Knob[]>([]), [q, setQ] = useState(''), [phrase, setPhrase] = useState('Melody'), [name, setName] = useState(item?.name ?? p.name), [plan, setPlan] = useState<Plan>({ ...PLAN, ...was?.plan }), [err, setErr] = useState(''), last = useRef({ state: '', changed: 0, stop: false, n: 0, t: 0 }), off = !now || !!busy || !!now.gone;
  const wrong = (e: unknown) => setErr(e instanceof Error ? e.message : String(e)), start = async (state: string) => { setErr(''); setNow(null); const a = await say<Now>('/open', { key: p.key, state }); last.current.state = state; last.current.changed = a.changed ?? 0; setKnobs(a.params ?? []); setNow(a); };
  useEffect(() => { let gone = false; void (async () => { try { await start(item ? await stateOf(item) : ''); } catch (e) { if (!gone) { wrong(e); setNow({ gone: true }); } } })(); return () => { gone = true; last.current.stop = true; clearTimeout(last.current.t); }; }, []);
  // What is turned in the plugin's own window shows here, and its sound is kept in case it crashes.
  const keep = async () => { last.current.state = b64(new Uint8Array(await (await ask('/state', {})).arrayBuffer())); }, read = async () => { const a = await say<Now>('/params', {}); setKnobs(a.params ?? []); await keep(); };
  useEffect(() => { if (off) return; let on = true, t = 0; const tick = async () => { try { const a = await say<Now>('/now'); if (!on) return; if (a.gone) { setNow({ gone: true }); setErr(a.why ?? 'The plugin was closed.'); return; } if (!a.busy) { setNow(n => (n && (n.shown !== a.shown || n.window !== a.window) ? { ...n, ...a } : n)); if (a.changed !== last.current.changed) { last.current.changed = a.changed ?? 0; await read(); } } } catch { /* the next one tells */ } if (on) t = window.setTimeout(() => void tick(), 500); }; t = window.setTimeout(() => void tick(), 500); return () => { on = false; clearTimeout(t); }; }, [off]);
  const ph = PHRASES[phrase]!, step = 60 / 120 / 4, listen = () => { setErr(''); const n = ++last.current.n; void play(ph.notes.map(([t, d, k, v]) => ({ t: t * step, d: d * step, k: (plan.kit ? 36 : plan.hi <= 60 ? 40 : 60) + k, v: v ?? 0.8 })), ph.len * step + 1.5).then(s => { const g = loudest(s); if (g < -80) setErr('No sound came out. Some plugins need a preset to be chosen first.'); else if (n === last.current.n) void hear(s, Math.min(4, Math.pow(10, (-18 - g) / 20))); }).catch(wrong); };
  const turn = (k: Knob, v: number) => { clearTimeout(last.current.t); last.current.t = window.setTimeout(() => void keep().catch(() => {}), 800); setKnobs(l => l.map(x => (x.id === k.id ? { ...x, value: v } : x))); void say<Now>('/set', { id: k.id, value: v }).then(a => setKnobs(l => l.map(x => (x.id === k.id && x.value === v ? { ...x, text: a.text ?? '' } : x)))).catch(wrong); };
  /** Records every key and puts the result into the library. onto: the item it replaces. */
  const record = async (onto?: Item) => {
    last.current.stop = false; const keys = keysOf(plan), takes: Take[] = [], tot = keys.length * plan.vels.length, secs = plan.hold + plan.tail; let i = 0; setBusy('Listening');
    try {
      let release = 0.3; if (!plan.kit) { release = 0; for (const k of [keys[keys.length >> 1]!, keys[keys.length >> 2]!]) { const s = await play([{ t: 0, d: 0.6, k, v: 0.8 }], 6); release = Math.max(release, releaseOf(s, 0.6)); } }
      for (const vel of plan.vels) for (const key of keys) { if (last.current.stop) return; setBusy(`Recording ${++i} of ${tot}`); const s: Sample = await play([{ t: 0, d: plan.hold, k: key, v: vel }], secs); takes.push({ key, vel, s }); }
      setBusy('Saving'); const m = capture(name.trim() || p.name, takes, plan, release); if (!m.zones.length) throw new Error('No sound came out. Some plugins need a preset to be chosen first.');
      const plugin = b64(new Uint8Array(await (await ask('/state', {})).arrayBuffer())), from: FromPlugin = { key: p.key, name: p.name, vendor: p.vendor, plan }, tag = plan.kit ? 'drum kits' : plan.hi <= 60 ? 'bass' : group(p.features), body = { name: name.trim() || p.name, data: { plugin: from, ...(plan.kit ? { bank: 128 } : {}) } }, file = packMulti(m, plugin), it = onto ? await api.save(onto.id, { ...body, rev: onto.rev }) : await api.create({ kind: 'inst', tags: [tag, 'plugin'], ...body });
      const saved = await api.upload(it.id, 'instrument.frgi', file); putItem(saved); await tap('', plan.kit ? 38 : 60, 0.8, itemSound(saved).inst, 500); toast(onto ? `"${saved.name}" has its new sound, in every song that uses it.` : `"${saved.name}" is in the library, with the plugins.`); return saved;
    } catch (e) { wrong(e); return undefined; } finally { setBusy(''); }
  };
  const shown = knobs.filter(k => `${k.group} ${k.name}`.toLowerCase().includes(q.toLowerCase())), range = RANGES.findIndex(([, r]) => r.lo === plan.lo && r.hi === plan.hi && !!r.kit === !!plan.kit), size = keysOf(plan).length * plan.vels.length * (plan.hold + plan.tail * +!!plan.kit) * RATE * 4 / 1e6;
  return <div className="col" style={{ gap: 12 }}>{err && <p className="bad-text" role="alert">{err}</p>}
    {now?.gone ? <div className="row"><button className="main" onClick={() => void start(last.current.state).catch(e => { wrong(e); setNow({ gone: true }); })}>Open it again</button><button onClick={back}>Back to the list</button></div> : !now ? <p role="status">Opening {p.name}…</p> : <>
      <div className="row wrap"><IB cls="main big" i={I.play} s={17} tip="Hear it" off={off} run={listen} /><select aria-label="What it plays" value={phrase} onChange={e => setPhrase(e.target.value)}>{Object.keys(PHRASES).map(x => <option key={x}>{x}</option>)}</select>{now.window && <button className={now.shown ? 'on' : ''} disabled={off} data-tip="Its own window, with its presets and all its knobs" onClick={() => void say<Now>('/window', { show: !now.shown, title: `${p.name} in Fragor` }).then(a => setNow(n => ({ ...n, ...a }))).catch(wrong)}>{now.shown ? 'Close its window' : 'Open its window'}</button>}<button className="ghost end" disabled={!!busy} onClick={back}>Another plugin</button></div>
      {now.window && <p className="dim sm">Choose a preset or turn knobs in its window, then press Play here: the plugin is heard through Fragor, so its own keyboard stays silent.</p>}
      {!!knobs.length && <details open={!now.window}><summary>Knobs ({knobs.length})</summary><input type="search" aria-label="Search knobs" placeholder="Search knobs" value={q} style={{ width: '100%', margin: '6px 0' }} onChange={e => setQ(e.target.value)} /><div className="plugknobs">{shown.slice(0, 200).map(k => <label key={k.id} data-tip={k.group || undefined}><span className="cut">{k.name}</span><input type="range" aria-label={k.name} disabled={off} min={k.min} max={k.max} step={k.steps ? 1 : (k.max - k.min) / 500} value={k.value} onChange={e => turn(k, +e.target.value)} onDoubleClick={() => turn(k, k.def)} /><span className="mono cut">{k.text}</span></label>)}</div>{shown.length > 200 && <p className="dim sm">These are the first 200. Search for the others.</p>}</details>}
      <hr /><h2>Record it into Fragor</h2><p className="dim sm">Fragor plays the keys one after the other and keeps the result. The instrument then works in every song, in exports and for friends who don't have the plugin.</p>
      <label className="row">Name<input className="grow end" aria-label="Name" maxLength={120} value={name} onChange={e => setName(e.target.value)} /></label>
      <label className="row">Keys<select className="end" aria-label="Keys" value={range < 0 ? 1 : range} onChange={e => setPlan({ ...PLAN, ...plan, hold: plan.kit ? PLAN.hold : plan.hold, tail: PLAN.tail, ...RANGES[+e.target.value]![1] })}>{RANGES.map(([n], i) => <option key={n} value={i}>{n}</option>)}</select></label>
      {!plan.kit && <label className="row" data-tip="What holds on longer goes round in a loop. Slow, moving sounds need more">Hold each key for<select className="end" aria-label="Hold each key for" value={plan.hold} onChange={e => setPlan({ ...plan, hold: +e.target.value })}>{[1.5, 3, 5, 8].map(x => <option key={x} value={x}>{x} seconds</option>)}</select></label>}
      <label className="row" data-tip="Many instruments change their tone when played harder">Strength<select className="end" aria-label="Strength" value={plan.vels.length} onChange={e => setPlan({ ...plan, vels: e.target.value === '1' ? [0.8] : [0.35, 0.65, 1] })}><option value="1">one, louder and softer by volume</option><option value="3">three: soft, normal and hard</option></select></label>
      <p className="dim sm">{keysOf(plan).length * plan.vels.length} recordings from {keyName(plan.lo)} to {keyName(plan.hi)}, about {Math.max(1, Math.round(size))} MB.</p>
      <div className="row wrap">{busy ? <><span role="status">{busy}…</span><button className="end" onClick={() => { last.current.stop = true; }}>Stop</button></> : <>{item && <button className="main" disabled={off} onClick={() => void record(item).then(i => i && close())}>Save changes</button>}<button className={item ? '' : 'main'} disabled={off} onClick={() => void record().then(i => { if (i) { ui.set({ plugins: null }); void ask('/close', {}).catch(() => {}); addChannel(itemSound(i)); } })}>{item ? 'Record as another' : 'Record, and add as a channel'}</button></>}</div></>}</div>;
}
const group = (f: string[]) => (f.includes('piano') ? 'piano' : f.includes('drum') || f.includes('drum-machine') ? 'percussive' : 'synth lead');
