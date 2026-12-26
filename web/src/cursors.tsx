// Seeing where the others are: their cursors, their symbols on tabs and patterns, reactions that float up, and
// following somebody. A cursor travels as a place in the music, because everybody scrolls and zooms differently.
import { useEffect, useRef, useState } from 'react';
import { COLORS, me, moveTo, onPlaces, onReact, party, places, SHAPES, type At } from './live.ts';
import { go, Store, ui, type Room } from './store.ts';
import { Reaction } from './reactions.tsx';
import { Icon } from './ui.tsx';

type Spot = [string, number, number];
const inBox = (b: DOMRect, x: number, y: number): [number, number] => [(x - b.left) / (b.width || 1), (y - b.top) / (b.height || 1)];
/** What is under the mouse, in the words of the music. */
function spotAt(x: number, y: number): { m: Spot | null; k?: string } {
  const el = document.elementsFromPoint(x, y).find(e => !e.closest('.rolltip,.now,.mark,.fit')); if (!el || el.closest('.party,.veil,.menu,.pop')) return { m: null };
  const roll = el.closest<HTMLElement>('canvas.roll'); if (roll) { const b = roll.getBoundingClientRect(), d = roll.dataset, rows = d.rows!.split(',').map(Number), i = (y - b.top - +d.ruler!) / +d.zy! + +d.top!, n = Math.min(rows.length - 1, Math.max(0, Math.floor(i))); return { ...(d.chans ? { k: d.chans.split(',')[n]! } : {}), m: ['roll', (x - b.left - +d.keys!) / +d.zx! + +d.x!, rows[n]! + Math.min(0.999, Math.max(0, i - n))] }; }
  const trk = el.closest<HTMLElement>('.trk[data-track]'), lane = trk?.querySelector('.lane')?.getBoundingClientRect(); if (trk && lane && x > trk.getBoundingClientRect().left + 216) return { m: ['list', (x - lane.left) / ui.v.zoom, (y - lane.top) / lane.height], k: trk.dataset.track! };
  const bars = el.closest('.ruler')?.children[1]?.getBoundingClientRect(); if (bars) return { m: ['bars', (x - bars.left) / ui.v.zoom, (y - bars.top) / bars.height] };
  const at = el.closest<HTMLElement>('[data-at]'); return { m: at ? ['@' + at.dataset.at!, ...inBox(at.getBoundingClientRect(), x, y)] : null };
}
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
/** Where that place is on this screen, if it is on it at all. far: beyond the edge of the view. */
function screenOf(a: At): { x: number; y: number; far: boolean } | null {
  if (!a.m || a.r !== ui.v.room) return null; const [zone, p, q] = a.m, within = (b: DOMRect, x: number, y: number, left = 0, top = 0) => { const X = clamp(x, b.left + left, b.right - 8), Y = clamp(y, b.top + top, b.bottom - 8); return { x: X, y: Y, far: X !== x || Y !== y }; };
  if (zone === 'roll') { const c = document.querySelector<HTMLElement>('canvas.roll'); if (!c || a.p !== ui.v.pat) return null; const b = c.getBoundingClientRect(), d = c.dataset; if (!!d.chans !== !!a.k) return screenOf({ ...a, m: ['@ch:' + (a.k || a.c), 0.3, 0.5] }); /* keys here, drums there: point at the channel instead */ const i = d.chans ? d.chans.split(',').indexOf(a.k!) : d.rows!.split(',').map(Number).indexOf(Math.floor(q)); return i < 0 ? null : within(b, b.left + +d.keys! + (p - +d.x!) * +d.zx!, b.top + +d.ruler! + (i + q % 1 - +d.top!) * +d.zy!, +d.keys!, +d.ruler!); }
  if (zone === 'list' || zone === 'bars') { const view = document.querySelector('.play')?.getBoundingClientRect(), l = (zone === 'bars' ? document.querySelector('.ruler')?.children[1] : document.querySelector(`.trk[data-track="${CSS.escape(a.k ?? '')}"] .lane`))?.getBoundingClientRect(); return view && l ? within(view, l.left + p * ui.v.zoom, l.top + q * l.height, 216, zone === 'bars' ? 0 : 50) : null; }
  const e = zone[0] === '@' ? document.querySelector(`[data-at="${CSS.escape(zone.slice(1))}"]`) : null; if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + clamp(p, 0, 1) * b.width, y: b.top + clamp(q, 0, 1) * b.height, far: false };
}

/** Which room and pattern everybody is in. Unlike their cursors this changes seldom, so it is a store. */
const where = new Store<{ at: Record<number, { r: string; p: string }> }>({ at: {} }); let wasWhere = '';
onPlaces.add(() => { const at = Object.fromEntries([...places].map(([id, a]) => [id, { r: a.r ?? '', p: a.p ?? '' }])), t = JSON.stringify(at); if (t !== wasWhere) { wasWhere = t; where.set({ at }); } });
/** The symbols of those who are in a room, or have a pattern open in it. */
export function Here({ room, pat }: { room: Room; pat?: string }) {
  const at = where.use(w => w.at), folk = party.use(p => p.people), l = folk.filter(p => p.here && at[p.id]?.r === room && (pat === undefined || at[p.id]!.p === pat)); if (!l.length) return null;
  return <span className="here">{l.map(p => <span key={p.id} style={{ color: COLORS[p.slot] }} role="img" aria-label={`${p.name} is here`} data-tip={`${p.name} is here`}><Icon p={SHAPES[p.slot]!} s={9} /></span>)}</span>;
}

let mouse: [number, number] | null = null; export let lastSpot: At = {};
interface Float { id: number; e: string; x: number; y: number; name: string; slot: number }
/** Everything that floats above the app. */
export function Cursors() {
  const folk = party.use(p => p.people), state = party.use(p => p.state), mine = party.use(p => p.me), follow = party.use(p => p.follow), on = state === 'live', box = useRef<HTMLDivElement>(null), [floats, setFloats] = useState<Float[]>([]);
  // Our own place, sent a few times a second at most, and only when it changed.
  useEffect(() => {
    if (!on) return; let t = 0; const tell = () => { t = 0; const u = ui.v, s = mouse && !document.hidden ? spotAt(...mouse) : { m: null }, a: At = { r: u.room, p: u.pat, c: u.ch, ...s }; if (a.m) { a.m = [a.m[0], +a.m[1].toFixed(3), +a.m[2].toFixed(3)]; lastSpot = a; } moveTo(a); }, soon = () => { t ||= window.setTimeout(tell, 45); };
    const mv = (e: PointerEvent) => { mouse = [e.clientX, e.clientY]; soon(); }, out = (e: PointerEvent) => { if (!e.relatedTarget) { mouse = null; soon(); } }; addEventListener('pointermove', mv, true); document.addEventListener('pointerout', out); addEventListener('scroll', soon, true); addEventListener('wheel', soon, true); const un = ui.sub(soon); soon();
    return () => { clearTimeout(t); removeEventListener('pointermove', mv, true); document.removeEventListener('pointerout', out); removeEventListener('scroll', soon, true); removeEventListener('wheel', soon, true); un(); };
  }, [on]);
  // The others, moved along smoothly.
  useEffect(() => {
    if (!on) return; let r = 0; const now = new Map<number, { x: number; y: number }>();
    const f = () => { r = requestAnimationFrame(f); for (const el of box.current?.querySelectorAll<HTMLElement>('.cursor') ?? []) { const id = +el.dataset.id!, a = places.get(id), to = a && screenOf(a); if (!to) { el.style.display = 'none'; now.delete(id); continue; } const p = now.get(id) ?? { x: to.x, y: to.y }; p.x += (to.x - p.x) * 0.35; p.y += (to.y - p.y) * 0.35; now.set(id, p); el.style.display = ''; el.style.opacity = to.far ? '0.45' : '1'; el.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px)`; } }; f(); return () => cancelAnimationFrame(r);
  }, [on]);
  useEffect(() => { let n = 0; const f = (by: number, e: string, at: unknown) => { const p = party.v.people.find(x => x.id === by), s = at && typeof at === 'object' ? screenOf(tidyAt(at)) : null, tab = document.querySelector(`nav [data-room="${CSS.escape(places.get(by)?.r ?? ui.v.room)}"]`)?.getBoundingClientRect(); if (!p) return; const x = s?.x ?? (tab ? tab.left + tab.width / 2 : innerWidth / 2), y = s?.y ?? (tab ? tab.bottom + 80 : innerHeight * 0.7); setFloats(l => [...l.slice(-40), { id: ++n, e, x: x + Math.random() * 24 - 12, y, name: p.name, slot: p.slot }]); }; onReact.add(f); return () => { onReact.delete(f); }; }, []);
  // Following somebody: their room, pattern and place. Any click, key or turn of the wheel of one's own lets go.
  useEffect(() => {
    if (!follow) return; const f = () => { const a = places.get(follow); if (!a) return; const u = ui.v; if (a.r !== u.room && (a.r === 'patterns' || a.r === 'playlist')) go(a.r); if (a.r === ui.v.room && ((a.p && a.p !== u.pat) || (a.c && a.c !== u.ch))) ui.set({ ...(a.p ? { pat: a.p } : {}), ...(a.c ? { ch: a.c } : {}) }); const to = screenOf(a); if (!to?.far || !a.m) return; if (a.m[0] === 'roll') document.querySelector('canvas.roll')?.dispatchEvent(new CustomEvent('look', { detail: a.m })); else if (a.m[0] === 'list' || a.m[0] === 'bars') { const e = document.querySelector('.play'); if (e) { e.scrollLeft = Math.max(0, a.m[1] * ui.v.zoom - e.clientWidth / 2); document.querySelector(`.trk[data-track="${CSS.escape(a.k ?? '')}"]`)?.scrollIntoView({ block: 'nearest' }); } } };
    const off = (e: Event) => { if (!(e.target as Element).closest?.('.party,.following')) party.set({ follow: 0 }); }; onPlaces.add(f); f(); addEventListener('pointerdown', off, true); addEventListener('keydown', off, true); addEventListener('wheel', off, true); return () => { onPlaces.delete(f); removeEventListener('pointerdown', off, true); removeEventListener('keydown', off, true); removeEventListener('wheel', off, true); };
  }, [follow]);
  const who = folk.find(p => p.id === follow && p.here), theirs = where.use(w => w.at[follow]?.r); useEffect(() => { if (follow && !who) party.set({ follow: 0 }); }, [follow, who]);
  return <><div ref={box} className="cursors" aria-hidden="true">{on && folk.filter(p => p.here && p.id !== mine).map(p => <div key={p.id} className="cursor" data-id={p.id} style={{ display: 'none', color: COLORS[p.slot] }}><svg width="16" height="18" viewBox="0 0 16 18"><path d="M1 1l5 15 2.600-6.200L15 7.500z" fill="currentColor" stroke="#0C0D10" strokeWidth="1.200" strokeLinejoin="round" /></svg><b style={{ background: COLORS[p.slot] }}><Icon p={SHAPES[p.slot]!} s={8} />{p.name}</b></div>)}
    {floats.map(f => <div key={f.id} className="float" style={{ left: f.x, top: f.y }} onAnimationEnd={() => setFloats(l => l.filter(x => x.id !== f.id))}><Reaction e={f.e} s={34} /><i style={{ color: COLORS[f.slot] }}>{f.name}</i></div>)}</div>
    {who && <div className="following" role="status" style={{ borderColor: COLORS[who.slot] }}>Following {who.name}{theirs === 'effects' || theirs === 'instruments' || theirs === 'library' ? `, who is in the ${theirs === 'effects' ? 'Effects room' : theirs === 'instruments' ? 'Instruments room' : 'Library'}` : ''}<button className="small" onClick={() => party.set({ follow: 0 })}>Let go</button></div>}</>;
}
/** Places come from other people's computers, so only what looks like one gets through. */
export function tidyAt(v: unknown): At { const a = (v ?? {}) as Record<string, unknown>, t = (x: unknown) => (typeof x === 'string' ? x.slice(0, 60) : ''), m = a.m as unknown[]; return { r: t(a.r), p: t(a.p), c: t(a.c), k: t(a.k), m: Array.isArray(m) && typeof m[0] === 'string' && Number.isFinite(m[1]) && Number.isFinite(m[2]) ? [t(m[0]), m[1] as number, m[2] as number] : null }; }
export const myName = () => me()?.name ?? (ui.v.myName || 'Me');
