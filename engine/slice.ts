// Finds where to cut a recording: in equal parts, or at its hits.
import type { Sample } from './types.ts';

export const evenly = (n: number, from = 0, to = 1): number[] => Array.from({ length: n }, (_, i) => +(from + (to - from) * i / n).toFixed(6));
/** Where the hits begin, 0..1. fine: 0..1, how small a hit still counts. The first cut is always the start. */
export function atHits(s: Sample, fine = 0.5, most = 64): number[] {
  const hop = Math.max(1, Math.round(s.sr / 400)), n = Math.floor(s.l.length / hop), e = new Float64Array(n); let last = 0, lr = 0; const r = s.r ?? s.l;
  for (let i = 0; i < n; i++) { let a = 0; for (let j = i * hop; j < (i + 1) * hop; j++) { const x = s.l[j]!, y = r[j]!, d = x - last * 0.9, q = y - lr * 0.9; last = x; lr = y; a += d * d + q * q; } e[i] = Math.sqrt(a / hop); } // the difference between samples hears the snap of a hit better than its body
  const top = e.reduce((a, x) => Math.max(a, x), 1e-9), rise = Array.from(e, (x, i) => { let was = 0; for (let j = Math.max(0, i - 8); j < i; j++) was = Math.max(was, e[j]!); return (x - was) / top; }), need = 0.4 * Math.pow(0.05, fine), gap = Math.round(400 * 0.05), o: number[] = []; let at = -gap;
  for (let i = 1; i < n; i++) if (rise[i]! > need && i - at >= gap) { let j = i; while (j > 1 && j > i - 6 && e[j - 1]! > e[i]! * 0.08 && e[j - 1]! < e[j]!) j--; o.push(j * hop / s.l.length); at = i; }
  if (!o.length || o[0]! > 0.004) o.unshift(0); else o[0] = 0; return o.slice(0, most).map(x => +x.toFixed(6));
}
