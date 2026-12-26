// Reactions pinned to a bar of the playlist. They are part of the song, so they are still there the next day.
import { useState } from 'react';
import { REACTIONS, reactionName } from '../../engine/reactions.ts';
import { uid } from '../../engine/song.ts';
import type { Mark } from '../../engine/types.ts';
import { seek } from './audio.ts';
import { myName } from './cursors.tsx';
import { me, party } from './live.ts';
import { Reaction } from './reactions.tsx';
import { edit, Store, useSong } from './store.ts';
import { Dialog, openMenu } from './ui.tsx';

const pinning = new Store<{ t: number | null }>({ t: null });
export const pinAt = (t: number) => pinning.set({ t: Math.max(0, Math.round(t / 4) * 4) });
const bar = (t: number) => Math.floor(t / 16) + 1;
export function PinDialog() { const t = pinning.use(p => p.t); return t === null ? null : <Pinning t={t} />; }
function Pinning({ t }: { t: number }) {
  const [e, setE] = useState(REACTIONS[0]![0]), [text, setText] = useState(''), close = () => pinning.set({ t: null });
  return <Dialog title={`Pin a reaction to bar ${bar(t)}`} close={close}><form className="col" onSubmit={x => { x.preventDefault(); edit(s => { (s.marks ??= []).push({ id: uid(), t, e, by: myName(), ...(text.trim() ? { text: text.trim().slice(0, 200) } : {}) }); }); close(); }}><div className="reacts" role="radiogroup" aria-label="Reaction" style={{ border: 0, padding: 0 }}>{REACTIONS.map(([x, name]) => <button key={x} type="button" role="radio" aria-checked={x === e} aria-label={name} data-tip={name} className={x === e ? 'on' : 'ghost'} onClick={() => setE(x)}><Reaction e={x} s={22} /></button>)}</div>
    <input autoFocus aria-label="A few words" placeholder="A few words, if you like" maxLength={200} value={text} onChange={x => setText(x.target.value)} /><div className="row"><button type="submit" className="main">Pin it</button><button type="button" onClick={close}>Cancel</button></div></form></Dialog>;
}
export function Pins({ z }: { z: number }) {
  const l = useSong(s => s.marks), folk = party.use(p => p.people); void folk; if (!l?.length) return null; const mine = (m: Mark) => { const p = me(); return !p || p.role === 'host' || m.by === p.name; };
  return <>{l.map(m => <button key={m.id} className="pin" style={{ left: m.t * z }} aria-label={`${reactionName(m.e)} from ${m.by} at bar ${bar(m.t)}${m.text ? ': ' + m.text : ''}`} data-tip={`${m.by}${m.text ? ': ' + m.text : ''}`} onPointerDown={e => e.stopPropagation()} onClick={e => openMenu(e, [{ text: <span className="row"><Reaction e={m.e} />{m.by}{m.text ? ': ' + m.text : ''}</span> }, { label: 'Put the playhead here', run: () => seek(m.t) }, { label: 'Take the pin away', bad: true, off: !mine(m), run: () => edit(s => { s.marks = s.marks?.filter(x => x.id !== m.id); if (!s.marks?.length) delete s.marks; }) }])}><Reaction e={m.e} s={22} /></button>)}</>;
}
