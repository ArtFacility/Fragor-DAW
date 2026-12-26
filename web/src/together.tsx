// Making music together, as it looks: starting and joining a session, who is there, what they may do, and the chat.
import { reactionName } from '../../engine/reactions.ts';
import { Reaction } from './reactions.tsx';
import { useEffect, useRef, useState } from 'react';
import { SWITCHES, type May } from '../../engine/may.ts';
import { about, learn, visiting } from './about.ts';
import { api } from './api.ts';
import { lastSpot } from './cursors.tsx';
import { chat, COLORS, end, host, join, keepAndOpen, keepCopy, kick, leave, leaveOver, listen, me, party, react, setOpts, setWho, SHAPE_NAMES, SHAPES, type Options, type Person } from './live.ts';
import { oops, Store, toast, ui } from './store.ts';
import { confirmed, Dialog, I, IB, Icon, openMenu } from './ui.tsx';

export const Badge = ({ slot, s = 12, tip }: { slot: number; s?: number; tip?: string }) => <span className="badge" data-tip={tip} role="img" aria-label={tip ?? SHAPE_NAMES[slot]} style={{ color: COLORS[slot] }}><Icon p={SHAPES[slot]!} s={s} /></span>;
const door = new Store({ open: false, invite: '' });
export const openDoor = (invite = '') => door.set({ open: true, invite });
/** An invite is a link with #join=…, or what follows it. */
export const inviteOf = (t: string) => { t = t.trim(); const m = /[#&]join=([^&\s]+)/.exec(t); return m ? decodeURIComponent(m[1]!) : t; };

/** Which way an invite goes, and what the host will ask for. In the app, a link, a code or a direct invite goes through one's own Fragor. */
function wayOf(raw: string): [string, string?] {
  raw = raw.trim(); if (about.v.v.mode !== 'app' || raw.startsWith(location.origin + '/')) return [inviteOf(raw)]; if (/^[a-f0-9]{32}$/.test(raw)) return [raw]; const via = `api/live/via?invite=${encodeURIComponent(raw)}`;
  if (raw.startsWith('fragor1.')) { try { return [JSON.parse(atob(raw.slice(8).replaceAll('-', '+').replaceAll('_', '/'))).t, via]; } catch { throw new Error('This invite is not complete. Copy all of it.'); } }
  const t = inviteOf(raw).split('@')[0]!, c = t.replace(/[-\s]/g, '').toUpperCase(); return [c.length === 8 ? c : t, via];
}
const ways = new Store({ open: false }); export const openWays = () => ways.set({ open: true });
/** The app only: how friends reach this computer. */
function Ways() {
  const open = ways.use(w => w.open), s = about.use(a => a.v.settings), id = party.use(p => p.id), had = party.use(p => !!p.door), [way, setWay] = useState('relay'), [relay, setRelay] = useState(''), [pass, setPass] = useState(''), [addr, setAddr] = useState(''), [port, setPort] = useState('8107'), [busy, setBusy] = useState(false), close = () => ways.set({ open: false });
  useEffect(() => { if (open && s) { setWay(s.way || 'relay'); setRelay(s.relay); setAddr(s.address); setPort(String(s.port || 8107)); setPass(''); setBusy(false); } }, [open]); if (!open) return null;
  const go = (e: React.FormEvent) => { e.preventDefault(); setBusy(true); void api.door(id, way === 'relay' ? { way, address: relay, password: pass } : { way, address: addr, port: +port || 0 }).then(async r => { party.set({ door: r.door }); await learn(); close(); }, x => { setBusy(false); oops(x); }); };
  return <Dialog title="How do your friends come in?" close={close}><form className="col" style={{ gap: 12 }} onSubmit={go}><div className="col" role="radiogroup" aria-label="Way in" style={{ gap: 8 }}><label className="row"><input type="radio" name="way" checked={way === 'relay'} onChange={() => setWay('relay')} /><span><strong>Over a relay</strong><br /><span className="dim sm">You get a code to pass on. Works from everywhere, also in a plain browser. The relay can be yours or a friend's.</span></span></label><label className="row"><input type="radio" name="way" checked={way === 'direct'} onChange={() => setWay('direct')} /><span><strong>Straight to this computer</strong><br /><span className="dim sm">For the same network, a private network such as Tailscale, or an open port on your router. Your friends need the Fragor app.</span></span></label></div>
    {way === 'relay' ? <><label>Address of the relay<input autoFocus value={relay} onChange={e => setRelay(e.target.value)} placeholder="relay.example.org" spellCheck={false} /></label><label>Its password for hosts, if it has one<input type="password" value={pass} onChange={e => setPass(e.target.value)} placeholder={s?.password && relay === s.relay ? 'Kept from last time' : ''} autoComplete="off" /></label></> : <><label>Your address from outside, only if they are not in your network<input value={addr} onChange={e => setAddr(e.target.value)} placeholder="Leave empty at home" spellCheck={false} /></label><label>Port<input inputMode="numeric" style={{ width: 90 }} value={port} onChange={e => setPort(e.target.value)} /></label></>}
    {had && <p className="dim sm">Whoever came in the present way has to join again with the new invite.</p>}
    <div className="row"><button className="main" disabled={busy || (way === 'relay' && !relay.trim())}>{busy ? 'Opening…' : 'Let them in'}</button><button type="button" onClick={close}>Not now</button></div></form></Dialog>;
}

export function FolkButton() {
  const p = party.use(v => v), on = p.state !== 'off', unread = p.chat.length - p.seen;
  return <><button className={'folk' + (p.open && on ? ' on' : '')} aria-label={on ? 'People in this session' : 'Make music together'} data-tip={on ? 'People, chat and invites' : 'Make music together: start a session or join one'} aria-expanded={on ? p.open : undefined} onClick={() => (on ? party.set(v => ({ open: !v.open, seen: v.chat.length })) : openDoor())}>{on ? <>{p.people.filter(x => x.here).map(x => <Badge key={x.id} slot={x.slot} tip={x.name} />)}{!p.open && unread > 0 && <span className="mono unread">{unread}</span>}</> : <Icon p={I.folk} s={16} />}</button><Door /><Ways /></>;
}

const MAY: May = { notes: true, arrange: true, instruments: true, mixer: true, automation: true };
function Door() {
  const { open, invite } = door.use(v => v), [name, setName] = useState(ui.v.myName), [link, setLink] = useState(''), [busy, setBusy] = useState(false), [live, setLive] = useState<Awaited<ReturnType<typeof api.sessions>>>([]), close = () => door.set({ open: false, invite: '' });
  useEffect(() => { const f = () => { const m = inviteOf(location.hash); if (location.hash.includes('join=') && m && !visiting()) { history.replaceState(null, '', location.pathname + location.search); openDoor(m); } }; f(); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  useEffect(() => { if (open) { setBusy(false); setLink(''); api.sessions().then(setLive).catch(() => setLive([])); } }, [open]); if (!open) return null;
  const go = (f: () => Promise<unknown>) => { ui.set({ myName: name.trim() }); setBusy(true); void f().then(close, e => { setBusy(false); oops(e); }); }, ready = !!name.trim() && !busy;
  const start = () => go(async () => { await host(name, { role: 'editor', may: MAY, copy: true, locked: false } satisfies Options); if (about.v.v.mode === 'app') openWays(); }), enter = (t: string) => go(async () => { const [token, path] = wayOf(t); await join(token, name, path); }), others = live.filter(s => !s.locked);
  // Enter in any field presses the first button, with no mouse in it (detail 0): then a pasted invite goes first.
  return <Dialog title={invite ? 'Join a session' : 'Make music together'} close={close}><form className="col" style={{ gap: 12 }} onSubmit={e => { e.preventDefault(); if (ready && invite) enter(invite); }}><label>Your name<input autoFocus={!name} maxLength={24} value={name} onChange={e => setName(e.target.value)} placeholder="How others see you" /></label>
    {invite ? <button type="submit" className="main" disabled={!ready}>Join</button> : <><section className="col" style={{ gap: 6 }}><h2>Start a session</h2><p className="dim">Up to eight people work on the song that is open now. They see and hear only this song and its sounds, not the rest of your library.</p><button className="main" disabled={!ready} onClick={e => { e.preventDefault(); if (!e.detail && link.trim()) enter(link); else start(); }}>Start with this song</button></section><hr style={{ width: '100%' }} />
      <section className="col" style={{ gap: 6 }}><h2>Join one</h2>{others.map(s => <button key={s.id} type="button" className="row" disabled={!ready} style={{ justifyContent: 'space-between' }} onClick={() => enter(s.token)}><span className="cut">{s.song}</span><span className="dim sm">{s.host}, {s.here} there</span></button>)}<div className="row"><input className="grow" aria-label="Invite" placeholder={about.v.v.mode === 'app' ? 'Paste an invite or type a code' : 'Paste an invite'} value={link} onChange={e => setLink(e.target.value)} /><button type="button" disabled={!ready || !link.trim()} onClick={() => enter(link)}>Join</button></div></section></>}</form></Dialog>;
}

/** Above the song: only when something needs saying. */
export function SessionBar() {
  const p = party.use(v => v), [, tick] = useState(0); useEffect(() => { if (!p.hostAway) return; const t = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(t); }, [p.hostAway]);
  if (p.state === 'joining') return <div className="warn session" role="status"><span className="grow">Joining…</span></div>;
  if (p.state === 'lost') return <div className="warn session" role="status"><span className="grow">The connection dropped. You can go on; Fragor is reconnecting and sends what you did.</span></div>;
  if (p.state === 'over') return <div className="warn session" role="alert"><span className="grow">{p.why || 'The session is over.'} {p.opts.copy ? 'You can keep a copy of the song.' : 'The host has not allowed copies.'}</span>{p.opts.copy && <button className="main" onClick={() => void keepAndOpen().catch(oops)}>Keep a copy</button>}<button onClick={() => leaveOver()}>Close the song</button></div>;
  if (p.state === 'live' && p.hostAway) { const s = Math.max(0, Math.round((p.hostAway - Date.now()) / 1000)); return <div className="warn session" role="status"><span className="grow">The host is not connected. The session ends in {s > 90 ? `${Math.ceil(s / 60)} minutes` : `${s} seconds`} unless they come back.</span></div>; }
  return null;
}

const ROLE = { host: 'Host', editor: 'Editor', listener: 'Listener' } as const;
export const inviteLink = (token: string) => `${location.origin}${location.pathname}#join=${encodeURIComponent(token)}`;
const Switches = ({ may, set, off }: { may: May; set: (m: May) => void; off?: boolean }) => <div className="col" style={{ gap: 2 }}>{SWITCHES.map(([k, n]) => <label key={k} className="row sm"><input type="checkbox" disabled={!!off} checked={may[k]} onChange={e => set({ ...may, [k]: e.target.checked })} />{n}</label>)}</div>;
function Who({ p, mine }: { p: Person; mine: boolean }) {
  const [open, setOpen] = useState(false), v = party.use(v => v), meNow = v.me === p.id, menu = (e: React.MouseEvent) => openMenu(e, [{ label: p.role === 'editor' ? 'Make a listener' : 'Make an editor', run: () => setWho(p.id, { role: p.role === 'editor' ? 'listener' : 'editor', may: p.may, same: !p.own }) }, ...(p.role === 'editor' ? [{ label: 'Choose what they may change', run: () => setOpen(true) }] : []), '-', { label: 'Take out of the session', bad: true, run: () => void confirmed(`Take ${p.name} out?`, 'The door closes with them, so nobody can come in with the old invite until you open it again.', 'Take out').then(y => { if (y) kick(p.id); }) }]);
  return <li className={'person' + (p.here ? '' : ' away')}><div className="row"><Badge slot={p.slot} s={14} /><button className="ghost small grow cut name" disabled={meNow || !p.here} aria-pressed={v.follow === p.id} data-tip={meNow ? undefined : `Follow ${p.name}`} aria-label={meNow ? p.name : `Follow ${p.name}`} onClick={() => party.set({ follow: v.follow === p.id ? 0 : p.id })}>{p.name}{meNow && <span className="dim"> (you)</span>}</button>{p.listen && <span className="dim" data-tip="Listens together"><Icon p={I.ear} /></span>}<span className="dim sm">{p.here ? ROLE[p.role] : 'away'}</span>{mine && !meNow && <IB i={I.down} tip={`What ${p.name} may do`} run={menu} />}</div>
    {open && mine && p.role === 'editor' && <div className="own"><Switches may={p.may} set={may => setWho(p.id, { role: p.role, may })} /><div className="row">{p.own && <button className="small" onClick={() => setWho(p.id, { role: p.role, may: p.may, same: true })}>Same as everybody</button>}<button className="small ghost" onClick={() => setOpen(false)}>Done</button></div></div>}</li>;
}
export function Panel() {
  const p = party.use(v => v), list = useRef<HTMLDivElement>(null), [text, setText] = useState(''), [set, setSet] = useState(false), mine = me()?.role === 'host', self = me(); useEffect(() => { list.current?.scrollTo(0, 1e6); }, [p.chat, p.open]);
  if (!p.open || p.state === 'off' || p.state === 'joining') return null; const over = p.state === 'over', copyLink = () => void navigator.clipboard.writeText(p.door?.invite || inviteLink(p.token)).then(() => toast('The invite is copied. Send it to whoever should join.'), () => toast('The browser does not allow copying. Select the link by hand.', true));
  return <aside className="party" aria-label="Session" onKeyDown={e => { if ((e.target as HTMLElement).tagName === 'INPUT') e.stopPropagation(); }}><div className="bar"><h2 className="cut">{p.song}</h2><IB cls="end" i={I.right} tip="Fold away" run={() => party.set({ open: false })} /></div>
    <ul className="people">{p.people.map(x => <Who key={x.id} p={x} mine={mine && !over} />)}</ul>
    {!over && <div className="col" style={{ padding: '0 12px 10px', gap: 6 }}>{mine && <>{p.door && <div className="own col" style={{ gap: 4 }}>{p.door.code && <span className="mono code sel-text" aria-label="Join code">{p.door.code}</span>}{p.door.up ? <span className="dim sm">{p.door.way === 'relay' ? 'Friends type this code, or open the invite in a browser.' : 'Friends paste the invite into their Fragor app.'}</span> : <span className="sm bad" role="alert">{p.door.why}</span>}</div>}<div className="row">{about.v.v.mode === 'app' && !p.door ? <button className="grow main" onClick={openWays}>Let friends in</button> : <button className="grow" onClick={copyLink}>Copy the invite</button>}{about.v.v.mode === 'app' && p.door && <button onClick={openWays}>Change</button>}<button aria-expanded={set} onClick={() => setSet(!set)}>Rules</button></div>
      {set && <div className="own col" style={{ gap: 8 }}><label className="sm">New people are <select aria-label="New people are" value={p.opts.role} onChange={e => setOpts({ role: e.target.value as 'editor' })}><option value="editor">editors</option><option value="listener">listeners</option></select></label><div><p className="dim sm">Editors may change</p><Switches may={p.opts.may} set={may => setOpts({ may })} /></div><label className="row sm"><input type="checkbox" checked={p.opts.copy} onChange={e => setOpts({ copy: e.target.checked })} />Guests may keep a copy</label></div>}
      <label className="row sm"><input type="checkbox" checked={!p.opts.locked} onChange={e => setOpts({ locked: !e.target.checked })} />New people can come in</label></>}
      {self?.role === 'listener' && <p className="dim sm">You are a listener: you can play the song, chat and react.</p>}
      <label className="row sm" data-tip="Everybody who ticks this hears the same thing at the same moment. Play, stop and jumps count for all of them"><input type="checkbox" checked={!!self?.listen} onChange={e => listen(e.target.checked)} />Listen together</label>
      {!mine && p.opts.copy && <button className="small" onClick={() => void keepCopy().catch(oops)}>Keep a copy of the song</button>}</div>}
    <div className="chat" ref={list} role="log" aria-label="Chat">{p.chat.map((l, i) => { const w = p.people.find(x => x.id === l.by), again = p.chat[i - 1]?.by === l.by; return <p key={l.t + ':' + i}>{!again && <strong style={{ color: w ? COLORS[w.slot] : 'var(--dim)' }}>{l.name}</strong>}<span className="sel-text">{l.text}</span></p>; })}{!p.chat.length && <p className="dim sm">Say hello. What you write here is not kept after the session.</p>}</div>
    {!over && <><div className="reacts" role="group" aria-label="Reactions">{p.reactions.map(e => <button key={e} className="ghost" aria-label={`React with ${reactionName(e)}`} data-tip={reactionName(e)} onClick={() => react(e, lastSpot)}><Reaction e={e} s={22} /></button>)}</div>
      <form className="row" style={{ padding: 10 }} onSubmit={e => { e.preventDefault(); if (text.trim()) chat(text); setText(''); }}><input className="grow" aria-label="Write to everybody" placeholder="Write to everybody" maxLength={500} value={text} onChange={e => setText(e.target.value)} /></form>
      <div className="row" style={{ padding: '0 10px 10px' }}>{mine ? <button className="grow bad" onClick={() => void confirmed('End the session?', 'The song is saved in your library. Everybody else is disconnected.', 'End it').then(y => { if (y) end(); })}>End the session</button> : <button className="grow" onClick={() => leave()}>Leave</button>}</div></>}</aside>;
}
