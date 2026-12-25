// Dedicated servers: signing in, the first account, people and sharing projects. Relays: the way in with a code.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { about, learn, visiting } from './about.ts';
import { api, type Right } from './api.ts';
import { join, party, resumeSeat } from './live.ts';
import { inviteOf } from './together.tsx';
import { lib, oops, saveNow, Store, toast, ui } from './store.ts';
import { ask, confirmed, Dialog, I, Pop } from './ui.tsx';

/** What stands before the app: nothing, a login, or a door for people with an invite. */
export function Gate({ children }: { children: ReactNode }) {
  const { v, known, guest } = about.use(a => a), state = party.use(p => p.state), [tried, setTried] = useState(false); useEffect(() => { void learn(); }, []);
  useEffect(() => { if (known && !tried) { if (v.mode === 'server' && !v.user && v.guests && (location.hash.includes('join=') || sessionStorage.length)) about.set({ guest: true }); if (visiting()) { lib.set({ ready: true }); ui.set({ room: 'patterns', focus: '', project: null }); resumeSeat(); } setTried(true); } }, [known]);
  if (!known || !tried) return null; if (visiting()) return state === 'off' || (state === 'joining') || (state === 'over' && !party.v.song) ? <Visit /> : children; if (v.mode === 'server' && !v.user) return <SignIn setup={!!v.setup} guests={!!v.guests} />; void guest; return children;
}
const Card = ({ children }: { children: ReactNode }) => <main className="gate"><div className="col"><h1>Fragor</h1>{children}</div>{<Said />}</main>;
const Said = () => { const u = ui.use(v => v); return u.toast ? <div className={'toast ' + u.toastKind} role="status">{u.toast}</div> : null; };
const send = (e: FormEvent, f: () => Promise<unknown>, busy: (b: boolean) => void, why: (t: string) => void) => { e.preventDefault(); busy(true); why(''); void f().then(() => busy(false), x => { busy(false); why(x instanceof Error ? x.message[0]!.toUpperCase() + x.message.slice(1) + '.' : String(x)); }); };

function SignIn({ setup, guests }: { setup: boolean; guests: boolean }) {
  const [name, setName] = useState(ui.v.myName), [pass, setPass] = useState(''), [code, setCode] = useState(''), [busy, setBusy] = useState(false), [why, setWhy] = useState('');
  return <Card><p className="dim">{setup ? 'This server is new. Make the first account, which looks after the others.' : 'Sign in to your account on this server.'}</p><form className="col" style={{ gap: 12 }} onSubmit={e => send(e, async () => { await (setup ? api.setup(code, name, pass) : api.login(name, pass)); await learn(); }, setBusy, setWhy)}>
    {setup && <label>Setup code<input autoFocus value={code} onChange={e => setCode(e.target.value)} placeholder="From the server's log" autoComplete="off" /></label>}<label>Name<input autoFocus={!setup} maxLength={24} value={name} onChange={e => setName(e.target.value)} autoComplete="username" /></label><label>Password<input type="password" value={pass} onChange={e => setPass(e.target.value)} autoComplete={setup ? 'new-password' : 'current-password'} minLength={setup ? 8 : undefined} /></label>{setup && <p className="dim sm">At least eight characters.</p>}
    {why && <p role="alert" className="bad">{why}</p>}<button className="main" disabled={busy || !name.trim() || !pass}>{setup ? 'Make the account' : 'Sign in'}</button></form>{guests && !setup && <button className="ghost" onClick={() => about.set({ guest: true })}>Join a session as a guest</button>}</Card>;
}

function Visit() {
  const p = party.use(v => v), relay = about.use(a => a.v.mode === 'relay'), [name, setName] = useState(ui.v.myName), [code, setCode] = useState(() => (location.hash.includes('join=') ? inviteOf(location.hash) : '')), given = location.hash.includes('join='), joining = p.state === 'joining';
  const go = (e: FormEvent) => { e.preventDefault(); ui.set({ myName: name.trim() }); const t = inviteOf(code), c = relay ? t.replace(/[-\s]/g, '').toUpperCase() : t; void join(c, name, `api/live/ws?code=${encodeURIComponent(c)}`).catch(oops); };
  return <Card><p className="dim">Make music together, in the browser. You need {relay ? 'a code' : 'an invite'} from whoever hosts the session.</p><form className="col" style={{ gap: 12 }} onSubmit={go}><label>{relay ? 'Code' : 'Invite'}<input autoFocus={!code} className="mono" value={code} onChange={e => setCode(e.target.value)} placeholder={relay ? 'K7QF-2MXP' : 'Paste it here'} autoComplete="off" spellCheck={false} /></label><label>Your name<input autoFocus={!!code} maxLength={24} value={name} onChange={e => setName(e.target.value)} placeholder="How others see you" /></label>
    {p.state === 'over' || p.why ? <p role="alert" className="bad">{p.why}</p> : null}<button className="main" disabled={joining || !name.trim() || !code.trim()}>{joining ? 'Joining…' : 'Join'}</button></form>{relay ? <p className="dim sm">Nothing you make here stays on this relay. The host's computer keeps the song.</p> : <button className="ghost" onClick={() => { history.replaceState(null, '', location.pathname); about.set({ guest: false }); }}>Sign in instead</button>}{void given}</Card>;
}

// ---- Signed in ----
const shown = new Store<{ people: boolean; share: string }>({ people: false, share: '' });
export const shareProject = (p: string) => shown.set({ share: p });
export function AccountButton() {
  const v = about.use(a => a.v); if (!v.user) return null;
  const change = async () => { const old = await ask('Your password now', '', 'Next', true); if (!old) return; const now = await ask('The new password, at least eight characters', '', 'Change', true); if (!now) return; await api.password(old, now); toast('Your password is changed. Other computers have to sign in again.'); };
  return <><Pop i={I.person} tip={`Signed in as ${v.user.name}`}>{close => <div className="col" style={{ width: 220, gap: 4 }}><h2 className="cut">{v.user!.name}</h2><button onClick={() => { close(); void change().catch(oops); }}>Change the password</button>{v.user!.admin && <button onClick={() => { close(); shown.set({ people: true }); }}>People on this server</button>}<button onClick={() => { close(); void saveNow().then(() => api.logout()).then(() => location.reload()).catch(oops); }}>Sign out</button></div>}</Pop><People /><Share /></>;
}
type P = Awaited<ReturnType<typeof api.people>>[number];
function People() {
  const open = shown.use(s => s.people), v = about.use(a => a.v), [l, setL] = useState<P[]>([]), [name, setName] = useState(''), [pass, setPass] = useState(''), get = () => api.people().then(setL).catch(oops), close = () => shown.set({ people: false }); useEffect(() => { if (open) void get(); }, [open]); if (!open) return null;
  const set = (p: P, c: Parameters<typeof api.setPerson>[1]) => void api.setPerson(p.id, c).then(get, oops);
  return <Dialog title="People on this server" close={close}><ul className="versions">{l.map(p => <li key={p.id} className="row"><span className="grow cut">{p.name}{p.off && <span className="dim"> (closed)</span>}{p.admin && <span className="dim"> (administrator)</span>}</span>{p.id !== v.user!.id && <><button className="small" onClick={() => void ask(`A new password for ${p.name}`, '', 'Set').then(n => { if (n) void api.setPerson(p.id, { password: n }).then(() => toast(`Tell ${p.name} the new password. They can change it after signing in.`), oops); })}>New password</button><button className="small" onClick={() => set(p, { admin: !p.admin })}>{p.admin ? 'No administrator' : 'Make administrator'}</button><button className="small" onClick={() => void (p.off ? Promise.resolve(true) : confirmed(`Close the account of ${p.name}?`, 'They are signed out at once. Their projects stay, and the account can be opened again.', 'Close it')).then(y => { if (y) set(p, { off: !p.off }); })}>{p.off ? 'Open again' : 'Close'}</button></>}</li>)}</ul>
    <form className="col" onSubmit={e => { e.preventDefault(); e.currentTarget.querySelector('input')!.focus(); void api.addPerson(name, pass).then(() => { toast(`${name} can sign in now. Tell them the password.`); setName(''); setPass(''); void get(); }, oops); }}><h3>New account</h3><div className="row"><input className="grow" aria-label="Name" placeholder="Name" maxLength={24} value={name} onChange={e => setName(e.target.value)} /><input className="grow" aria-label="First password" placeholder="First password" value={pass} onChange={e => setPass(e.target.value)} autoComplete="off" /><button disabled={!name.trim() || pass.length < 8}>Add</button></div></form>
    <label className="row"><input type="checkbox" checked={!!v.guests} onChange={e => void api.guests(e.target.checked).then(learn, oops)} />People without an account may join a session with an invite</label></Dialog>;
}
function Share() {
  const p = shown.use(s => s.share), me = about.use(a => a.v.user), [l, setL] = useState<P[]>([]), [r, setR] = useState<Record<string, Right>>({}); useEffect(() => { if (p) { setR({}); void Promise.all([api.people(), api.shared(p)]).then(([a, b]) => { setL(a.filter(x => x.id !== me?.id && !x.off)); setR(b); }, oops); } }, [p]); if (!p) return null;
  return <Dialog title={`Share "${p}"`} close={() => shown.set({ share: '' })}><p className="dim">Who may open the songs and sounds of this project. Nobody else on this server sees it.</p>{!l.length && <p>There is nobody else on this server yet.</p>}<ul className="versions">{l.map(x => <li key={x.id} className="row"><span className="grow cut">{x.name}</span><select aria-label={`${x.name} may`} value={r[x.id] ?? ''} onChange={e => void api.share(p, x.id, e.target.value as Right).then(setR, oops)}><option value="">does not see it</option><option value="view">may look and listen</option><option value="edit">may change it</option></select></li>)}</ul></Dialog>;
}
