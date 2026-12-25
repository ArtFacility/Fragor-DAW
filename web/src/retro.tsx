// The retro sound maker's screen: a grid to draw on, or a list of steps to type in.
import { useEffect, useRef, useState } from 'react';
import { blank, EFFECTS, HIGH, lastStep, LOW, order, STEPS, TICK, TONES, WAVES, type Retro, type Step } from '../../engine/retro.ts';
import { COLORS } from '../../engine/song.ts';
import { tap } from './audio.ts';
import { inst } from '../../engine/song.ts';
import { SCALES } from './presets.ts';
import { hearNow, put, room } from './room.ts';
import { ui } from './store.ts';
import { I, IB, keyName, keyOf, NOTES } from './ui.tsx';

const WCOL = [COLORS[1]!, COLORS[3]!, COLORS[4]!, COLORS[0]!, COLORS[5]!, COLORS[6]!, '#A9A59C', COLORS[2]!], WICON = ['M1 10l4-7 4 7 4-7', 'M1 10l8-7 2 7M11 10l2-2', 'M1 10l6-7v7l6-7v7', 'M1 10V3h4v7h4V3h4', 'M1 10V3h2v7h5V3h2v7h3', 'M1 9l2-5 2 3 2-3 2 5 2-5 2 3', 'M1 7l1.500-4 1 7 1.500-5 1 3 1.500-5 1 8 1.500-6 1 4L13 6', 'M1 10l4-7 4 7 4-7M2 11.500l4-7 4 7'];
const EICON = ['', 'M1 11L13 3', 'M1 7c1.500-5 3-5 4 0s2.500 5 4 0 2.500-5 4 0', 'M1 3c7 0 9 3 10 9M8.500 9.500L11 12l2-3', 'M1 11L13 3v8z', 'M1 3l12 8H1z', 'M1 11V8h2V5h2V2h2v9h2V8h2V5h2V2', 'M1 11h4V7h4V3h4'], SHORT = ['–', 'Sli', 'Vib', 'Drp', 'In', 'Out', 'Ar+', 'Arp'];
const RUL = 20, VOL = 56, ROW = 22, LEFT = 38, MONO = '"JetBrains Mono Variable"', NK = HIGH - LOW + 1;
type Area = 'loop' | 'pitch' | 'vol' | 'wave' | 'fx';
let pen = { w: 3, e: 0 }, tracker = false;
const Glyph = ({ d }: { d: string }) => <svg viewBox="0 0 14 14" width="16" height="16" aria-hidden="true"><path d={d} fill="none" stroke="currentColor" strokeWidth="1.300" strokeLinejoin="round" strokeLinecap="round" /></svg>;

export function RetroGrid({ p }: { p: Retro }) {
  const [, bump] = useState(0), [list, setList] = useState(tracker), [key, setKey] = useState(9), [scale, setScale] = useState('chromatic'), set = (c: Partial<Retro>, k = '') => put({ ...(room.v.patch as Retro), ...c }, k), choose = (c: Partial<typeof pen>) => { pen = { ...pen, ...c }; bump(n => n + 1); };
  const S = (k: 'speed' | 'times', n: string, tip: string, min: number, max: number, text: string) => <label data-tip={tip}>{n}<input type="range" aria-label={n} min={min} max={max} value={p[k]} onChange={e => set({ [k]: +e.target.value }, k)} onPointerUp={hearNow} onKeyUp={hearNow} style={{ width: 90 }} /><span className="mono" style={{ width: 52 }}>{text}</span></label>;
  return <><div className="row wrap tools" style={{ gap: '8px 16px' }}>
    <span className="group" role="group" aria-label="Wave">{WAVES.map((n, i) => <button key={n} className={'ib' + (pen.w === i ? ' on' : '')} aria-label={n} aria-pressed={pen.w === i} data-tip={`${n}: draws in this wave (${i})`} style={{ color: WCOL[i], borderColor: pen.w === i ? WCOL[i] : 'transparent' }} onClick={() => choose({ w: i })}><Glyph d={WICON[i]!} /></button>)}</span>
    <span className="group" role="group" aria-label="Step effect">{EFFECTS.map((n, i) => <button key={n} className={'ib' + (pen.e === i ? ' on' : '')} aria-label={i ? n : 'No effect'} aria-pressed={pen.e === i} data-tip={i ? n : 'No effect'} onClick={() => choose({ e: i })}>{i ? <Glyph d={EICON[i]!} /> : '–'}</button>)}</span>
    <label data-tip={TONES[p.tone]!.about}>Console<select aria-label="Console" value={p.tone} onChange={e => { set({ tone: +e.target.value }); hearNow(); }}>{TONES.map((t, i) => <option key={t.name} value={i}>{t.name}</option>)}</select></label>
    {S('speed', 'Step length', 'How long each step lasts', 1, 40, `${Math.round(p.speed * TICK * 1000)} ms`)}
    <span className="group end"><IB i={I.pencil!} tip="Draw" on={!list} run={() => setList((tracker = false))} /><IB i={I.rows!} tip="Type the steps in a list" on={list} run={() => setList((tracker = true))} /></span></div>
    {list ? <Tracker p={p} /> : <Grid p={p} root={key} scale={SCALES[scale]!} />}
    <div className="row wrap tools" style={{ gap: '8px 16px' }}><label data-tip="New notes keep to this scale">Scale<select aria-label="Key" value={key} disabled={scale === 'chromatic'} onChange={e => setKey(+e.target.value)}>{NOTES.map((n, i) => <option key={n} value={i}>{n}</option>)}</select><select aria-label="Scale" value={scale} onChange={e => setScale(e.target.value)}><option value="chromatic">any note</option>{Object.keys(SCALES).filter(n => n !== 'chromatic').map(n => <option key={n}>{n}</option>)}</select></label>
      {p.loop ? <><span className="dim sm">Steps {p.loop[0] + 1} to {p.loop[1]} loop</span>{!p.endless && S('times', 'Rounds', 'How many times the loop plays', 2, 12, String(p.times))}<label data-tip="The file is one round that joins without a gap, for engines, alarms and hums. The game repeats it."><input type="checkbox" checked={p.endless} onChange={e => { set({ endless: e.target.checked }); hearNow(); }} />Endless</label><button className="small ghost" onClick={() => { set({ loop: null, endless: false }); hearNow(); }}>No loop</button></> : <span className="dim sm">Drag along the step numbers to loop a part.</span>}</div></>;
}

function Grid({ p, root, scale }: { p: Retro; root: number; scale: number[] }) {
  const cv = useRef<HTMLCanvasElement>(null), wrap = useRef<HTMLDivElement>(null), info = useRef<HTMLSpanElement>(null), head = useRef<HTMLDivElement>(null), drag = useRef<{ area: Area; i: number; val: number; off: boolean } | null>(null), [w, setW] = useState(900), H = Math.min(640, Math.max(300, innerHeight - 470)), cw = (w - LEFT) / STEPS, bot = H - VOL - 2 * ROW, kh = (bot - RUL) / NK;
  const inScale = (k: number) => scale.includes((((k - root) % 12) + 12) % 12), snap = (k: number) => { for (let d = 0; d < 6; d++) { if (inScale(k - d) && k - d >= LOW) return k - d; if (inScale(k + d) && k + d <= HIGH) return k + d; } return k; };
  useEffect(() => { const o = new ResizeObserver(() => setW(wrap.current!.clientWidth)); o.observe(wrap.current!); return () => o.disconnect(); }, []);
  useEffect(() => {
    const el = cv.current!, q = devicePixelRatio || 1; el.width = Math.round(w * q); el.height = Math.round(H * q); const g = el.getContext('2d')!; g.setTransform(q, 0, 0, q, 0, 0); g.fillStyle = '#0C0D10'; g.fillRect(0, 0, w, H); g.font = `11px ${MONO}`; const X = (i: number) => LEFT + i * cw, some = scale.length < 12, end = lastStep(p);
    for (let k = LOW; k <= HIGH; k++) { const y = bot - (k - LOW + 1) * kh; if (some && inScale(k)) { g.fillStyle = (k - root) % 12 === 0 ? '#211E30' : '#15171C'; g.fillRect(LEFT, y, w - LEFT, kh); } if (k % 12 === 0) { g.fillStyle = '#33353F'; g.fillRect(LEFT, y + kh, w - LEFT, 1); g.fillStyle = '#A9A59C'; g.fillText(keyName(k), 4, y + kh); } }
    for (let i = 0; i <= STEPS; i++) { g.fillStyle = i % 8 === 0 ? '#5A5C68' : i % 4 === 0 ? '#33353F' : '#1B1D23'; g.fillRect(Math.round(X(i)), RUL, 1, H); }
    if (p.loop) { g.fillStyle = '#9A7FD626'; g.fillRect(X(p.loop[0]), 0, (p.loop[1] - p.loop[0]) * cw, H); g.fillStyle = '#9A7FD6'; g.fillRect(X(p.loop[0]), 0, (p.loop[1] - p.loop[0]) * cw, 3); }
    p.steps.forEach((s, i) => {
      const x = X(i); g.fillStyle = i < end ? '#A9A59C' : '#5A5C68'; g.fillText(String(i + 1), x + cw / 2 - (i > 8 ? 7 : 3.5), 14); if (!s.v) return; const c = WCOL[s.w]!, y = bot - (s.k - LOW + 0.5) * kh; g.fillStyle = c + '22'; g.fillRect(x + 2, y, cw - 3, bot - y); g.fillStyle = c; g.globalAlpha = 0.4 + s.v / 7 * 0.6; g.fillRect(x + 2, y - 3, cw - 3, 7); g.globalAlpha = 1;
      const vh = s.v / 7 * (VOL - 10); g.fillStyle = c; g.fillRect(x + 3, bot + VOL - vh, cw - 5, vh); g.fillRect(x + 2, bot + VOL + 2, cw - 3, ROW - 4);
      g.strokeStyle = '#0C0D10'; g.lineWidth = 1.4; g.save(); g.translate(x + cw / 2 - 7, bot + VOL + 4); g.stroke(new Path2D(WICON[s.w]!)); g.translate(0, ROW); g.strokeStyle = '#E8E6E1'; if (s.e) g.stroke(new Path2D(EICON[s.e]!)); g.restore();
    });
    g.fillStyle = '#33353F'; for (const y of [RUL, bot, bot + VOL, bot + VOL + ROW]) g.fillRect(0, y, w, 1); g.fillStyle = '#A9A59C'; g.fillText('Vol', 4, bot + 30); g.fillText('Wave', 4, bot + VOL + 15); g.fillText('FX', 4, bot + VOL + ROW + 15);
  }, [p, w, scale, root]);
  // The line that follows the sound.
  const at = room.use(r => r.at); useEffect(() => { let r = 0; const seq = order(p), f = () => { const h = head.current; if (!h) return; const n = Math.floor((performance.now() - at) / 1000 / (p.speed * TICK)); if (n >= 0 && n < seq.length && at) { h.style.display = ''; h.style.transform = `translateX(${LEFT + seq[n]! * cw}px)`; h.style.width = cw + 'px'; r = requestAnimationFrame(f); } else h.style.display = 'none'; }; f(); return () => cancelAnimationFrame(r); }, [at]);
  const spot = (e: React.PointerEvent) => { const b = cv.current!.getBoundingClientRect(), y = e.clientY - b.top, i = Math.min(STEPS - 1, Math.max(0, Math.floor((e.clientX - b.left - LEFT) / cw))), area: Area = y < RUL ? 'loop' : y < bot ? 'pitch' : y < bot + VOL ? 'vol' : y < bot + VOL + ROW ? 'wave' : 'fx'; return { i, area, val: (a: Area) => (a === 'pitch' ? snap(Math.min(HIGH, Math.max(LOW, Math.round(LOW + (bot - y) / kh - 0.5)))) : a === 'vol' ? Math.min(7, Math.max(0, Math.round((bot + VOL - y) / (VOL - 10) * 7))) : 0) }; };
  const draw = (area: Area, a: number, va: number, b: number, vb: number, off: boolean) => {
    const now = room.v.patch as Retro, steps = [...now.steps], lo = Math.min(a, b), hi = Math.max(a, b);
    for (let i = lo; i <= hi; i++) { const v = a === b ? vb : va + (vb - va) * (i - a) / (b - a), s = steps[i]!; steps[i] = off ? { ...s, v: 0 } : area === 'pitch' ? { k: snap(Math.round(v)), v: s.v || 5, w: pen.w, e: pen.e } : area === 'vol' ? { ...s, v: Math.round(v) } : area === 'wave' ? { ...s, w: pen.w } : { ...s, e: pen.e }; } put({ ...now, steps }, 'draw' + strokes);
  };
  const move = (e: React.PointerEvent) => {
    const s = spot(e), d = drag.current, q = p.steps[s.i]!; if (info.current) info.current.textContent = `Step ${s.i + 1}` + (s.area === 'pitch' ? `, ${keyName(s.val('pitch'))}` : s.area === 'vol' ? `, volume ${s.val('vol')}` : q.v ? `, ${s.area === 'wave' ? WAVES[q.w] : EFFECTS[q.e]}` : ''); if (!d) return;
    if (d.area === 'loop') { const a = Math.min(d.i, s.i), b = Math.max(d.i, s.i) + 1; put({ ...(room.v.patch as Retro), loop: b - a > 1 || d.val ? [a, b] : null, ...(b - a > 1 ? {} : { endless: false }) }, 'draw' + strokes); if (b - a > 1) d.val = 1; return; } const v = s.val(d.area); draw(d.area, d.i, d.val, s.i, v, d.off); d.i = s.i; d.val = v;
  };
  const down = (e: React.PointerEvent) => { cv.current!.setPointerCapture(e.pointerId); cv.current!.focus({ preventScroll: true }); strokes++; const s = spot(e); if (s.area === 'loop') { drag.current = { area: 'loop', i: s.i, val: 0, off: false }; return; } if (e.button === 1 || (e.altKey && s.area !== 'vol')) { const q = p.steps[s.i]!; if (q.v) choosePen(q); return; } drag.current = { area: s.area, i: s.i, val: s.val(s.area), off: e.button === 2 }; draw(s.area, s.i, 0, s.i, s.val(s.area), e.button === 2); }, choosePen = (q: Step) => { pen = { w: q.w, e: q.e }; room.set({}); };
  const up = (e: React.PointerEvent) => { const d = drag.current; if (!d) return; if (d.area === 'loop' && !d.val) move(e); drag.current = null; hearNow(); };
  const keys = (e: React.KeyboardEvent) => { const up = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0, side = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if ((!up && !side) || e.altKey) return; e.preventDefault(); const now = room.v.patch as Retro; if (up) put({ ...now, steps: now.steps.map(s => (s.v ? { ...s, k: Math.min(HIGH, Math.max(LOW, s.k + up * (e.shiftKey ? 12 : 1))) } : s)) }, 'keys'); else put({ ...now, steps: now.steps.map((_, i) => now.steps[(i - side + STEPS) % STEPS]!) }, 'keys'); hearNow(); };
  return <div ref={wrap} style={{ position: 'relative', height: H, flex: 'none' }}><canvas ref={cv} className="retro" tabIndex={0} role="application" aria-label={`Retro grid, ${p.steps.filter(s => s.v).length} steps sound. Arrow keys move the whole sound. The list view can be typed in.`} data-left={LEFT} data-cw={cw} data-bot={bot} data-kh={kh} style={{ width: w, height: H, touchAction: 'none', cursor: 'crosshair', display: 'block' }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; }} onPointerLeave={() => { if (info.current) info.current.textContent = 'Drag to draw, right-drag to silence, Alt+click to pick a step\'s wave'; }} onContextMenu={e => e.preventDefault()} onKeyDown={keys} />
    <div ref={head} style={{ position: 'absolute', left: 0, top: RUL, bottom: 0, background: '#FFFFFF20', pointerEvents: 'none', display: 'none' }} /><span ref={info} className="dim sm" style={{ position: 'absolute', right: 6, top: RUL + 4, pointerEvents: 'none', background: '#0C0D10C0', padding: '0 4px' }}>Drag to draw, right-drag to silence, Alt+click to pick a step's wave</span></div>;
}
let strokes = 0;

/** The same steps as a list: letters play and enter notes, digits the rest. */
function Tracker({ p }: { p: Retro }) {
  const [at, setAt] = useState<[number, number]>([0, 0]), el = useRef<HTMLDivElement>(null), oct = ui.use(u => u.octave), cell = (i: number, c: Partial<Step>) => { const now = room.v.patch as Retro; put({ ...now, steps: now.steps.map((s, j) => (j === i ? { ...s, ...c } : s)) }); }, go = (i: number, f: number) => setAt([(i + STEPS) % STEPS, Math.min(3, Math.max(0, f))]);
  const keys = (e: React.KeyboardEvent) => {
    const [i, f] = at, s = p.steps[i]!, k = e.key.toLowerCase(); if (e.ctrlKey || e.metaKey || e.altKey) return; let did = true;
    if (k === 'arrowdown') go(i + 1, f); else if (k === 'arrowup') go(i - 1, f); else if (k === 'arrowright') { if (f < 3) go(i, f + 1); else go(i + 8, 0); } else if (k === 'arrowleft') { if (f > 0) go(i, f - 1); else go(i - 8, 3); } else if (k === 'home') go(0, f); else if (k === 'end') go(STEPS - 1, f); else if (k === 'delete' || k === 'backspace') { cell(i, { v: 0 }); go(i + 1, f); } else if (k === '+' || k === '-') ui.set({ octave: Math.min(6, Math.max(2, oct + (k === '+' ? 1 : -1))) });
    else if (f === 0) { const n = keyOf(k), key = Math.min(HIGH, Math.max(LOW, oct * 12 + 12 + n)); if (n < 0) did = false; else { cell(i, { k: key, v: s.v || 5, ...(s.v ? {} : pen) }); void tap('', key, 0.7, inst('chip'), 120); go(i + 1, f); } } else if (/^[0-7]$/.test(k)) { cell(i, f === 1 ? { v: +k } : f === 2 ? { w: +k } : { e: +k }); go(i + 1, f); } else did = false;
    if (did) { e.preventDefault(); e.stopPropagation(); }
  };
  return <div className="col" style={{ gap: 6 }}><div ref={el} className="tracker mono" role="grid" tabIndex={0} aria-label="Steps as a list" aria-activedescendant={`st${at[0]}-${at[1]}`} onKeyDown={keys}>{p.steps.map((s, i) => <div key={i} role="row" className={(i % 4 === 0 ? 'beat' : '') + (p.loop && i >= p.loop[0] && i < p.loop[1] ? ' loop' : '')}><span className="dim">{String(i + 1).padStart(2, '0')}</span>{[s.v ? keyName(s.k).padEnd(3, '\u2007') : '···', s.v ? String(s.v) : '·', s.v ? WAVES[s.w]!.slice(0, 3) : '···', s.v ? SHORT[s.e]! : '···'].map((t, f) => <span key={f} id={`st${i}-${f}`} role="gridcell" aria-selected={at[0] === i && at[1] === f} className={at[0] === i && at[1] === f ? 'at' : ''} style={s.v && f !== 1 && f !== 3 ? { color: WCOL[s.w] } : undefined} onPointerDown={() => setAt([i, f])}>{t}</span>)}</div>)}</div>
    <p className="dim sm">Letters Z to M and Q to P enter notes, octave {oct} (+ and − change it). On volume, wave and effect type 0 to 7. Delete silences a step.</p></div>;
}
export const emptyRetro = (p: Retro): Retro => blank({ seed: p.seed, spread: p.spread, count: p.count, tone: p.tone, loud: p.loud ?? -16 });
