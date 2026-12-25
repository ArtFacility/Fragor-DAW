import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { fromUnit, toUnit, type Def } from '../../engine/defs.ts';
import { Store } from './store.ts';

export const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const KEYMAP = 'zsxdcvgbhnjm,l.;/', KEYMAP2 = 'q2w3er5t6y7ui9o0p';
/** Which note of the letter keyboard a key plays, from 0; -1 if none. */
export const keyOf = (k: string) => { const a = k.length === 1 ? KEYMAP.indexOf(k) : -1, b = k.length === 1 ? KEYMAP2.indexOf(k) : -1; return a >= 0 ? a : b >= 0 ? b + 12 : -1; };
export const keyName = (k: number) => NOTES[((k % 12) + 12) % 12]! + (Math.floor(k / 12) - 1);
export function show(d: Def, v: number): string {
  if (d.opts) return d.opts[Math.round(v)] ?? ''; if (d.unit === 'key') return keyName(v); if (d.k === 'vol') return v ? (20 * Math.log10(v)).toFixed(1) + ' dB' : 'silent'; if (d.k === 'pan') return Math.abs(v) < 0.005 ? 'centre' : Math.round(Math.abs(v) * 100) + (v < 0 ? ' L' : ' R');
  if (d.unit === 's') return v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s'; if (d.unit === 'Hz') return v >= 1000 ? (v / 1000).toFixed(1) + ' kHz' : v < 20 ? v.toFixed(1) + ' Hz' : Math.round(v) + ' Hz';
  if (!d.unit && d.min === 0 && d.max === 1) return Math.round(v * 100) + '%'; const t = Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 || d.unit === 'oct' || d.unit === 'st' ? v.toFixed(1).replace('.0', '') : v.toFixed(2); return d.unit?.startsWith(':') ? t + d.unit : t + (d.unit ? ' ' + d.unit : '');
}
export const VOL: Def = { k: 'vol', name: 'Volume', min: 0, max: 1.25, def: 0.8 }, PAN: Def = { k: 'pan', name: 'Pan', min: -1, max: 1, def: 0 };

// ---- One menu for the whole app ----
export type MenuItem = { label: string; run: () => void; off?: boolean; bad?: boolean } | '-' | { text: string };
const menu = new Store<{ at: [number, number] | null; items: MenuItem[] }>({ at: null, items: [] });
export function openMenu(e: { clientX: number; clientY: number; preventDefault(): void; stopPropagation?(): void }, items: MenuItem[]) { e.preventDefault(); e.stopPropagation?.(); menu.set({ at: [e.clientX, e.clientY], items }); }
export function MenuHost() {
  const m = menu.use(v => v), r = useRef<HTMLDivElement>(null), close = () => menu.set({ at: null });
  useLayoutEffect(() => { const d = r.current; if (!d || !m.at) return; const b = d.getBoundingClientRect(); d.style.left = Math.max(4, Math.min(m.at[0], innerWidth - b.width - 6)) + 'px'; d.style.top = Math.max(4, Math.min(m.at[1], innerHeight - b.height - 6)) + 'px'; d.querySelector('button')?.focus({ preventScroll: true }); }, [m]);
  useEffect(() => { if (!m.at) return; const f = (e: Event) => { if (!(e.target instanceof Node && r.current?.contains(e.target))) close(); }; addEventListener('pointerdown', f, true); addEventListener('blur', close); return () => { removeEventListener('pointerdown', f, true); removeEventListener('blur', close); }; }, [m]);
  if (!m.at) return null;
  return <div className="menu" role="menu" ref={r} onContextMenu={e => e.preventDefault()} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') close(); if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const l = [...r.current!.querySelectorAll('button')], i = l.indexOf(document.activeElement as HTMLButtonElement); l[(i + (e.key === 'ArrowDown' ? 1 : -1) + l.length) % l.length]?.focus(); } }}>
    {m.items.map((x, i) => x === '-' ? <hr key={i} /> : 'text' in x ? <p key={i}>{x.text}</p> : <button key={i} role="menuitem" disabled={!!x.off} className={x.bad ? 'bad' : ''} onClick={() => { close(); x.run(); }}>{x.label}</button>)}</div>;
}

// ---- Asking for something: a name, a number, or a yes ----
interface Ask { title: string; text?: string; value?: string; ok: string; secret?: boolean; done: (v: string | null) => void }
const asking = new Store<{ a: Ask | null }>({ a: null });
export const ask = (title: string, value: string, ok = 'OK', secret = false) => new Promise<string | null>(done => asking.set({ a: { title, value, ok, done, secret } }));
export const confirmed = (title: string, text: string, ok: string) => new Promise<boolean>(done => asking.set({ a: { title, text, ok, done: v => done(v !== null) } }));
let asked = 0;
export function AskHost() { const a = asking.use(v => v.a), n = useMemo(() => ++asked, [a]); return a && <Ask key={n} a={a} />; }
function Ask({ a }: { a: NonNullable<typeof asking.v.a> }) {
  const [v, setV] = useState(a.value ?? ''), end = (r: string | null) => { asking.set({ a: null }); a.done(r); };
  return <Dialog title={a.title} close={() => end(null)}><form className="col" onSubmit={e => { e.preventDefault(); end(v.trim() || (a.value === undefined ? 'yes' : null)); }}>{a.text && <p>{a.text}</p>}{a.value !== undefined && <input aria-label={a.title} type={a.secret ? 'password' : 'text'} autoFocus value={v} onFocus={e => e.target.select()} onChange={e => setV(e.target.value)} />}<div className="row"><button type="submit" className="main" autoFocus={a.value === undefined}>{a.ok}</button><button type="button" onClick={() => end(null)}>Cancel</button></div></form></Dialog>;
}
export function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null), [was] = useState(() => document.activeElement as HTMLElement | null); useEffect(() => { const d = el.current!; if (!d.contains(document.activeElement)) d.querySelector<HTMLElement>('input,select,button')?.focus(); return () => { if (was?.isConnected && !d.contains(was)) was.focus({ preventScroll: true }); }; }, []);
  // A button that vanishes takes the focus with it: keys then reach the page behind. The topmost dialog takes them back.
  const shut = useRef(close); shut.current = close; useEffect(() => { const f = (e: KeyboardEvent) => { if (e.target !== document.body || [...document.querySelectorAll('.veil')].at(-1) !== el.current) return; e.stopImmediatePropagation(); if (e.key === 'Escape') shut.current(); else el.current!.querySelector<HTMLElement>('input,select,button:not(:disabled)')?.focus(); }; addEventListener('keydown', f, true); return () => removeEventListener('keydown', f, true); }, []);
  /** Tab stays inside. */
  const round = (e: React.KeyboardEvent) => { const l = [...el.current!.querySelectorAll<HTMLElement>('input,select,button,textarea,[tabindex="0"]')].filter(x => !(x as HTMLButtonElement).disabled && x.offsetParent), a = document.activeElement, end = e.shiftKey ? l[0] : l.at(-1); if (a === end || !el.current!.contains(a)) { e.preventDefault(); (e.shiftKey ? l.at(-1) : l[0])?.focus(); } };
  return <div ref={el} className="veil" onPointerDown={e => { if (e.target === e.currentTarget) close(); }} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') close(); else if (e.key === 'Tab') round(e); }}><div className="dialog" role="dialog" aria-modal="true" aria-label={title}><h1>{title}</h1>{children}</div></div>;
}

const arc = (r: number, a: number, b: number) => { const p = (t: number) => { const w = (t * 270 - 225) * Math.PI / 180; return `${(16 + r * Math.cos(w)).toFixed(2)} ${(16 + r * Math.sin(w)).toFixed(2)}`; }; return `M${p(a)}A${r} ${r} 0 ${(b - a) * 270 > 180 ? 1 : 0} 1 ${p(b)}`; };
/** A knob: drag up or down (Shift for fine), wheel, arrow keys, double-click to reset, right-click for a menu. */
export function Knob({ d, v, set, size = 26, color = 'var(--violet2)', label, auto, bare }: { d: Def; v: number; set: (v: number) => void; size?: number; color?: string; label?: string; auto?: (() => void) | undefined; bare?: boolean }) {
  const el = useRef<HTMLSpanElement>(null), drag = useRef<{ y: number; u: number } | null>(null), now = useRef({ v, set, d }); now.current = { v, set, d }; const u = toUnit(d, v), step = d.opts ? 1 / (d.max - d.min) : 0.02, from = d.min < 0 && d.max > 0 && !d.log ? toUnit(d, 0) : 0, name = label ?? d.name;
  const to = (x: number) => set(fromUnit(d, Math.min(1, Math.max(0, x))));
  useEffect(() => { const e = el.current!, f = (w: WheelEvent) => { w.preventDefault(); w.stopPropagation(); const { v, set, d } = now.current, s = d.opts ? 1 / (d.max - d.min) : w.shiftKey ? 0.004 : 0.025; set(fromUnit(d, Math.min(1, Math.max(0, toUnit(d, v) - Math.sign(w.deltaY || w.deltaX) * s)))); }; e.addEventListener('wheel', f, { passive: false }); return () => e.removeEventListener('wheel', f); }, []);
  const type = async () => { const t = await ask(`${name}${d.unit && d.unit !== 'key' ? ` (${d.unit})` : ''}`, String(+v.toFixed(4)), 'Set'); if (t !== null && isFinite(+t)) set(Math.min(d.max, Math.max(d.min, +t))); };
  const k = <span ref={el} className="kn" style={{ width: size, height: size }} role="slider" tabIndex={0} aria-label={name} aria-valuemin={d.min} aria-valuemax={d.max} aria-valuenow={v} aria-valuetext={show(d, v)} title={`${name}: ${show(d, v)}`}
    onPointerDown={e => { if (e.button) return; e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = { y: e.clientY, u }; }} onPointerMove={e => { const g = drag.current; if (!g) return; const n = g.u + (g.y - e.clientY) / (e.shiftKey ? 900 : d.opts ? 40 * d.opts.length : 170); g.u = n; g.y = e.clientY; to(n); }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} onDoubleClick={e => { e.stopPropagation(); set(d.def); }}
    onKeyDown={e => { const s = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step }[e.key]; if (s) { e.preventDefault(); e.stopPropagation(); to(u + s); } else if (e.key === 'Enter') { e.preventDefault(); void type(); } }}
    onContextMenu={e => openMenu(e, [{ text: `${name}: ${show(d, v)}` }, ...(auto ? [{ label: 'Automate this knob', run: auto }] : []), { label: 'Type a value', run: () => void type() }, { label: 'Reset', run: () => set(d.def) }])}>
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true"><circle cx="16" cy="16" r="10.5" fill="#20222A" stroke="#4A4C58" /><path d={arc(13.6, 0, 1)} fill="none" stroke="#33353F" strokeWidth="3" />{Math.abs(u - from) > 0.004 && <path d={arc(13.6, Math.min(u, from), Math.max(u, from))} fill="none" stroke={color} strokeWidth="3" />}<path d="M16 16V7.5" stroke="#E8E6E1" strokeWidth="2.4" transform={`rotate(${u * 270 - 135} 16 16)`} /></svg></span>;
  return bare ? k : <span className="knob"><span>{name}</span><span style={{ padding: '3px 0' }}>{k}</span><b>{show(d, v)}</b></span>;
}
/** A number that is applied on Enter or when leaving the field, so half-typed values change nothing. */
export function Num({ v, min, max, set, width = 58, label, tip }: { tip?: string; v: number; min: number; max: number; set: (v: number) => void; width?: number; label: string }) {
  const [t, setT] = useState<string | null>(null), done = () => { if (t !== null && t !== '' && isFinite(+t)) set(Math.min(max, Math.max(min, +t))); setT(null); };
  return <input type="number" className="mono" aria-label={label} data-tip={tip} style={{ width }} min={min} max={max} value={t ?? +v.toFixed(2)} onChange={e => { const n = e.target.value, by = (e.nativeEvent as InputEvent).inputType; if (!by) { setT(null); if (isFinite(+n)) set(Math.min(max, Math.max(min, +n))); } else setT(n); }} onBlur={done} onKeyDown={e => { if (e.key === 'Enter') { done(); e.currentTarget.blur(); } e.stopPropagation(); }} />;
}
/** An icon is a 14 by 14 drawing in lines; a path that starts with ! is filled. */
export const Icon = ({ p, s = 14 }: { p: string; s?: number }) => <svg viewBox="0 0 14 14" width={s} height={s} aria-hidden="true">{p[0] === '!' ? <path d={p.slice(1)} fill="currentColor" /> : <path d={p} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />}</svg>;
/** A button that is only an icon. tip explains it on hover and to screen readers; key is its shortcut. */
export function IB({ i, tip, k, on, cls = '', s = 15, run, off, bad }: { i: string; tip: string; k?: string; on?: boolean; cls?: string; s?: number; run: (e: React.MouseEvent) => void; off?: boolean; bad?: boolean }) { return <button className={`ib ${on ? 'on' : ''} ${bad ? 'bad' : ''} ${cls}`} aria-label={tip} {...(on === undefined ? {} : { 'aria-pressed': on })} data-tip={k ? `${tip}  ·  ${k}` : tip} disabled={!!off} onClick={run}><Icon p={i} s={s} /></button>; }
/** A slider with its name and value. done: when it is let go. */
export function Slide({ n, v, min, max, st = 1, u = '', tip, set, done }: { n: string; v: number; min: number; max: number; st?: number; u?: string; tip?: string | undefined; set: (v: number) => void; done: () => void }) { return <label data-tip={tip}><span>{n}</span><input type="range" min={min} max={max} step={st} value={v} onChange={e => set(+e.target.value)} onPointerUp={done} onKeyUp={done} /><span className="mono" style={{ width: 62, textAlign: 'right' }}>{+v.toFixed(3)}{u}</span></label>; }
/** An icon button, or one with a label, that opens a small panel under it. */
export function Pop({ i, tip, on, label, children }: { i: string; tip: string; on?: boolean; label?: ReactNode; children: (close: () => void) => ReactNode }) {
  const [at, setAt] = useState<[number, number] | null>(null), r = useRef<HTMLDivElement>(null), b = useRef<HTMLSpanElement>(null), close = () => { setAt(null); b.current?.querySelector('button')?.focus({ preventScroll: true }); }, flip = (e: React.MouseEvent) => { const q = e.currentTarget.getBoundingClientRect(); setAt(at ? null : [q.left, q.bottom + 5]); };
  useLayoutEffect(() => { const d = r.current; if (!d || !at) return; const q = d.getBoundingClientRect(); d.style.left = Math.max(4, Math.min(at[0], innerWidth - q.width - 6)) + 'px'; d.style.top = (at[1] + q.height > innerHeight - 4 ? Math.max(4, at[1] - q.height - 38) : at[1]) + 'px'; d.querySelector<HTMLElement>('input,button:not(:disabled)')?.focus({ preventScroll: true }); }, [at]);
  useEffect(() => { if (!at) return; const f = (e: Event) => { const n = e.target as Node; if (!r.current?.contains(n) && !b.current?.contains(n)) setAt(null); }; addEventListener('pointerdown', f, true); return () => removeEventListener('pointerdown', f, true); }, [at]);
  return <span ref={b} style={{ display: 'inline-flex' }}>{label ? <button aria-label={tip} data-tip={tip} aria-expanded={!!at} onClick={flip}>{label}</button> : <IB i={i} tip={tip} on={!!on} run={flip} />}{at && createPortal(<div ref={r} className="pop" role="dialog" aria-label={tip} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') close(); }}>{children(close)}</div>, document.body)}</span>;
}
/** Shows data-tip texts next to the pointer after a moment, sooner than the browser's own. */
export function TipHost() {
  const r = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let t = 0, warm = 0; const hide = () => { clearTimeout(t); if (r.current?.style.display === 'block') warm = Date.now(); if (r.current) r.current.style.display = 'none'; };
    const over = (e: Event) => { const el = (e.target as Element | null)?.closest?.('[data-tip]') as HTMLElement | null; hide(); if (!el || (e.type === 'focusin' && !el.matches(':focus-visible'))) return; t = window.setTimeout(() => { const d = r.current; if (!d || !el.isConnected) return; d.textContent = el.dataset.tip!; d.style.display = 'block'; const a = el.getBoundingClientRect(), b = d.getBoundingClientRect(); d.style.left = Math.max(4, Math.min(innerWidth - b.width - 4, a.left + a.width / 2 - b.width / 2)) + 'px'; d.style.top = (a.bottom + 6 + b.height > innerHeight ? a.top - b.height - 6 : a.bottom + 6) + 'px'; }, Date.now() - warm < 400 ? 40 : 380); };
    addEventListener('pointerover', over); addEventListener('focusin', over); addEventListener('pointerdown', hide, true); addEventListener('keydown', hide, true); addEventListener('blur', hide); return () => { removeEventListener('pointerover', over); removeEventListener('focusin', over); removeEventListener('pointerdown', hide, true); removeEventListener('keydown', hide, true); removeEventListener('blur', hide); };
  }, []);
  return <div ref={r} className="tip" aria-hidden="true" style={{ display: 'none' }} />;
}
export const I = { plug: 'M4.500 1.500v3M9.500 1.500v3M2.800 4.500h8.400V7a4.200 4.200 0 01-8.400 0zM7 11.200V13', bench: 'M1 2h3.200v6H5.200V2h3.600v6H9.800V2H13v10H1z', grid: 'M2 2h4v4H2zM8 2h4v4H8zM2 8h4v4H2zM8 8h4v4H8z', person: 'M7 6.500a2.600 2.600 0 100-5.200 2.600 2.600 0 000 5.200zM2 13c0-2.800 2-4.700 5-4.700s5 1.900 5 4.700', pin: 'M7 12.800C4 9.500 2.500 7.500 2.500 5.500a4.500 4.500 0 019 0c0 2-1.500 4-4.500 7.300zM7 4v3M5.500 5.500h3', folk: 'M5 6.500a2.200 2.200 0 100-4.400 2.200 2.200 0 000 4.400zM1.200 12c0-2.400 1.600-4 3.800-4s3.800 1.600 3.800 4M9.300 2.300a2.200 2.200 0 010 4M10.300 8.200c1.500.500 2.500 1.900 2.500 3.800', folder: 'M1.500 11.500v-9h4l1.500 1.500h5.500v7.500z', simple: 'M2 3h10M2 7h6M2 11h3', x: 'M3 3l8 8M11 3l-8 8', left: 'M9 2L4 7l5 5', right: 'M5 2l5 5-5 5', full: 'M2 5V2h3M9 2h3v3M12 9v3H9M5 12H2V9', shut: 'M5 2v3H2M12 5H9V2M9 12V9h3M2 9h3v3', plus: 'M7 2v10M2 7h10', down: 'M2 5l5 5 5-5', up: 'M2 9l5-5 5 5',
  first: 'M3 2v10M11.5 2.5L5.5 7l6 4.5z', play: '!M3.2 1.6l9 5.4-9 5.4z', stop: '!M3 3h8v8H3z', undo: 'M5 1.5L2 4.5l3 3M2.2 4.5H8a3.7 3.7 0 010 7.5H5', redo: 'M9 1.5l3 3-3 3M11.8 4.5H6A3.7 3.7 0 006 12h3',
  metro: 'M5.2 1.5h3.6L11.5 12.5h-9zM7 9.5l4.6-6.5M3.6 9.5h6.8', keys: 'M1.5 3h11v8.5h-11zM5.2 7.5v4M8.8 7.5v4M5.2 3v4.5M8.8 3v4.5M4.4 3v4.3h1.6V3M8 3v4.3h1.6V3', send: 'M7 8.5V1.5M4 4.3l3-3 3 3M2 8v4.5h10V8', ok: 'M2.5 7.5l3 3 6-7', wait: 'M7 1.8a5.2 5.2 0 105.2 5.2M7 4v3.2l2 1.2', warn: 'M7 1.8L13 12H1zM7 5.8v2.8M7 10.3v.1',
  pencil: 'M2 12l.7-3L9.500 2.200l2.300 2.300L5 11.300zM8.300 3.400l2.300 2.300', brush: 'M12 1.800L6.300 7.300l1.500 1.500zM6 7.500c-2 0-2 1.500-2.400 3-.2.700-1 1.200-1.800 1.300 1.500.800 4.500.800 5.200-1 .3-.800.1-1.300-.3-1.700', select: 'M2 4V2h2M6 2h2M10 2h2v2M12 6v2M12 10v2h-2M8 12H6M4 12H2v-2M2 8V6', cut: 'M4 10.500a1.500 1.500 0 11-3 0 1.500 1.500 0 013 0zM13 10.500a1.500 1.500 0 11-3 0 1.500 1.500 0 013 0zM3.500 9.300L10 1.500M10.500 9.300L4 1.500',
  ghost: 'M2.500 12.500V6.500a4.500 4.500 0 019 0v6L9.800 11 8.400 12.500 7 11l-1.400 1.500L4.200 11zM5.300 6v.8M8.700 6v.8', rows: 'M1.500 2.500h11M1.500 5.500h11M1.500 8.500h11M1.500 11.500h11', wand: 'M2 12l6-6M10.500 1.500v3M9 3h3M11.500 7v2M10.500 8h2M5.500 1.500v2M4.500 2.500h2', fit: 'M1.500 3v8M12.500 3v8M4 7h6M5.500 5L3.700 7l1.800 2M8.500 5l1.800 2-1.800 2', locked: 'M3 6.500h8v6H3zM4.700 6.500V4.200a2.300 2.300 0 014.600 0v2.300', unlocked: 'M3 6.500h8v6H3zM4.700 6.500V4.200a2.300 2.300 0 014.400-.9',
  star: 'M7 1.600l1.700 3.500 3.800.500-2.800 2.700.700 3.800L7 10.300l-3.400 1.800.700-3.800L1.500 5.600l3.800-.5z', starred: '!M7 1l1.900 3.900 4.200.600-3.100 3 .8 4.200L7 10.700l-3.800 2 .8-4.200L.9 5.500l4.200-.6z', dice: 'M2.300 2.300h9.400v9.400H2.300zM5 5v.1M9 9v.1M9 5v.1M5 9v.1', nudge: 'M1.500 5c1.800-2 3.600-2 5.500 0s3.700 2 5.500 0M1.500 9.500c1.800-2 3.600-2 5.500 0s3.700 2 5.500 0', save: 'M2 2h8l2 2v8H2zM4.500 2v3h4V2M4.500 12V8.500h5V12',
  rec: '!M7 3a4 4 0 100 8 4 4 0 000-8z', hand: 'M7 12.500V7.500M4.700 8a2.500 2.500 0 114.600 0M2.500 9.500a5 5 0 119 0', spark: 'M5.500 2l1.200 3.300L10 6.500 6.700 7.700 5.500 11 4.300 7.700 1 6.500l3.300-1.200zM11 1.500v3M9.500 3h3M11.500 9.500v3M10 11h3', check: 'M9.200 9.200l3.300 3.300M6 10.500a4.500 4.500 0 110-9 4.500 4.500 0 010 9zM4 6l1.500 1.500L8 4.700',
  bulb: 'M5 10.500V9.500C3.500 8.600 2.800 7.300 2.800 5.800a4.200 4.200 0 018.400 0c0 1.500-.7 2.800-2.200 3.700v1zM5.500 12.500h3',
  copy: 'M4.5 4.5h7.5v7.5H4.5zM2 9.5V2h7.5', help: 'M5 5a2.1 2.1 0 113 2c-.7.4-1 .8-1 1.6M7 11v.1', ear: 'M2 5.2h2.2L7.5 2.5v9L4.2 8.8H2zM9.8 4.8a3 3 0 010 4.4M11.4 3a5.4 5.4 0 010 8', loop: 'M3 7V5.5A2.5 2.5 0 015.500 3H11M9 1l2 2-2 2M11 7v1.500A2.500 2.500 0 018.500 11H3M5 9l-2 2 2 2', back: 'M6 2.500L1.800 7 6 11.500M2 7h10.500', mixer: 'M3 1.500v11M7 1.500v11M11 1.500v11M1.600 8.500h2.800M5.600 4.500h2.800M9.600 9.500h2.800', fx: 'M1.500 7c1.400-6 2.800-6 4 0s2.600 6 4 0c.6-2.400 1.500-3 3-2', game: 'M4 4h6a3 3 0 013 3.500c-.3 3-2 4-3.400 2L8.800 9H5.200L4.400 9.500C3 11.500 1.300 10.500 1 7.500A3 3 0 014 4zM4.500 5.800v2M3.500 6.800h2M9.800 6.300v.1', trash: 'M2.500 4h9M5.500 4V2.300h3V4M3.500 4l.6 8h5.800l.6-8M6 6.500v3.200M8 6.500v3.200' };
export function download(b: BlobPart, name: string, type = 'application/octet-stream') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([b], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export function pickFiles(accept: string, multiple = true): Promise<File[]> { return new Promise(ok => { const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.multiple = multiple; i.onchange = () => ok([...(i.files ?? [])]); i.oncancel = () => ok([]); i.click(); }); }

// ---- Dragging things from the browser panel. The payload stays here; the drop reads it. ----
import type { Fx, FxType, Instrument } from '../../engine/types.ts';
/** Something that can sit on a channel. fx and from: only for instruments the user saved. key: how favourites know it. */
export interface Sound { name: string; inst: Instrument; fx?: Fx[]; from?: string; key?: string }
export type Drag = ({ kind: 'inst' } & Sound) | { kind: 'fig'; name: string } | { kind: 'fx'; type: FxType } | { kind: 'pat'; id: string } | { kind: 'fxmove'; id: string };
let dragging: Drag | null = null;
export const dragProps = (d: Drag) => ({ draggable: true, onDragStart: (e: React.DragEvent) => { dragging = d; e.dataTransfer.setData('text/plain', d.kind); e.dataTransfer.effectAllowed = 'copyMove'; e.stopPropagation(); }, onDragEnd: () => { dragging = null; } });
export function useDrop(want: (d: Drag) => boolean, drop: (d: Drag, e: React.DragEvent) => void) {
  const [over, setOver] = useState(false);
  return [over, { onDragOver: (e: React.DragEvent) => { if (dragging && want(dragging)) { e.preventDefault(); e.stopPropagation(); if (!over) setOver(true); } }, onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }, onDrop: (e: React.DragEvent) => { setOver(false); if (dragging && want(dragging)) { e.preventDefault(); e.stopPropagation(); drop(dragging, e); dragging = null; } } }] as const;
}
/** The edge between two panels, dragged up and down. */
export function Grip({ get, set, min, room = 240 }: { get: () => number; set: (h: number) => void; min: number; room?: number }) {
  return <div className="grip" data-tip="Drag to resize" role="separator" aria-orientation="horizontal" aria-label="Height of the lower part" aria-valuenow={Math.round(get())} tabIndex={0} onKeyDown={e => { const d = e.key === 'ArrowUp' ? 24 : e.key === 'ArrowDown' ? -24 : 0; if (d) { e.preventDefault(); e.stopPropagation(); set(Math.min(innerHeight - room, Math.max(min, get() + d))); } }} onPointerDown={e => { const el = e.currentTarget, y0 = e.clientY, h = get(); el.setPointerCapture(e.pointerId); const mv = (m: PointerEvent) => set(Math.min(innerHeight - room, Math.max(min, h + y0 - m.clientY))); el.addEventListener('pointermove', mv); el.addEventListener('pointerup', () => el.removeEventListener('pointermove', mv), { once: true }); }} />;
}
