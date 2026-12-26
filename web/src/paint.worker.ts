// Works out painted sounds beside the page, so that painting stays smooth. A newer picture of an instrument stops the one before.
import { keysOf } from '../../engine/capture.ts';
import { multiOf, planOf, quickly, renderPaint, takeOf, type Picture } from '../../engine/paint.ts';

export type PaintJob = { id: number; pic: Picture } & ({ name: string; key: number } | { f0: number; seed: number; stretch: number });
let last = 0;
onmessage = async ({ data: j }: MessageEvent<PaintJob>) => {
  if ('f0' in j) { const buf = renderPaint(j.pic, j.f0, { seed: j.seed, stretch: j.stretch }); postMessage({ id: j.id, buf }, { transfer: [buf.buffer] }); return; }
  last = j.id; postMessage({ id: j.id, first: quickly(j.name, j.pic, j.key) }); const plan = planOf(j.pic), takes = [];
  for (const k of keysOf(plan)) { await new Promise(r => setTimeout(r)); if (last !== j.id) { postMessage({ id: j.id, old: true }); return; } takes.push(takeOf(j.pic, k)); }
  postMessage({ id: j.id, all: multiOf(j.name, j.pic, takes, plan) });
};
