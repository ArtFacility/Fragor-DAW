// Asks the paint worker for sounds and keeps what it gave.
import type { Picture } from '../../engine/paint.ts';
import { remember } from '../../engine/paint.ts';
import type { Multi } from '../../engine/types.ts';
import PaintWorker from './paint.worker.ts?worker';

type Answer = { id: number; buf?: Float32Array; first?: Multi; all?: Multi; old?: true };
let w: Worker | null = null, n = 0; const waiting = new Map<number, (a: Answer) => void>();
function ask(job: object, on: (a: Answer) => void) { if (!w) { w = new PaintWorker(); w.onmessage = ({ data }: MessageEvent<Answer>) => waiting.get(data.id)?.(data); } const id = ++n; waiting.set(id, a => { if (!a.first) waiting.delete(id); on(a); }); w.postMessage({ id, ...job }); }
/** Works out a painted layer ahead, so that hearing it doesn't stop the page. */
export const prepare = (pic: Picture, o: { f0: number; seed: number; stretch: number }) => new Promise<void>(ok => ask({ pic, ...o }, a => { remember(pic, o.f0, { sr: 44100, seed: o.seed, stretch: o.stretch }, a.buf!); ok(); }));
const whole = new WeakMap<Picture, Multi>();
/** The instrument of a picture: first with one key for all, a moment later with all of them. Nothing more comes once another picture is asked for. */
export function instrument(pic: Picture, on: (m: Multi, all: boolean) => void) { const m = whole.get(pic); if (m) { on(m, true); return; } ask({ pic, name: 'Painted', key: 60 }, a => { if (a.first) on(a.first, false); else if (a.all) { whole.set(pic, a.all); on(a.all, true); } }); }
/** The finished instrument, whatever is painted meanwhile. */
export const finished = (pic: Picture) => new Promise<Multi>(ok => { const go = () => { const m = whole.get(pic); if (m) { ok(m); return; } ask({ pic, name: 'Painted', key: 60 }, a => { if (a.all) { whole.set(pic, a.all); ok(a.all); } else if (a.old) go(); }); }; go(); });
