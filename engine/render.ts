import { BLOCK, Engine } from './engine.ts';
import type { Multi, PlayMode, Sample, Song } from './types.ts';

export interface Bank { samples: Map<string, Sample>; multis: Map<string, Multi> }
export interface RenderOpts { mode: PlayMode; sr?: number; seamless?: boolean; track?: string; masterFx?: boolean; tail?: number; quiet?: boolean; onProgress?: (f: number) => void }
export const songEnd = (s: Song) => Math.max(16, ...s.tracks.flatMap(t => t.clips.map(c => c.t + c.l)));

/** Renders as heard. quiet stops once the last tail has gone, instead of measuring all of it. seamless plays the range twice and keeps the second pass, so the tails of its end are already in its start. Voices never sound twice quite the same, so the first moment is blended from what really came after the end. */
export function render(song: Song, bank: Bank, o: RenderOpts): Sample {
  const sr = o.sr ?? 44100, e = new Engine(sr); e.samples = bank.samples; e.multis = bank.multis; e.setSong(song); e.masterFx = o.masterFx ?? true; e.onlyTrack = o.track ?? '';
  e.play(o.mode, -1, !!o.seamless); const [a, b] = e.range(), len = Math.round((b - a) * e.sps), skip = o.seamless ? len : 0, join = o.seamless ? Math.min(Math.round(sr * 0.015), len >> 2) : 0, on = [new Float32Array(join), new Float32Array(join)] as const, total = o.seamless ? len : len + Math.round((o.tail ?? 4) * sr);
  const L = new Float32Array(total), R = new Float32Array(total), x = new Float32Array(BLOCK), y = new Float32Array(BLOCK); let last = 0;
  for (let i = 0, k = 0; i < skip + total + join; i += BLOCK) {
    e.process(x, y); for (let j = 0; j < BLOCK; j++) { const q = i + j - skip; if (q >= 0 && q < total) { L[q] = x[j]!; R[q] = y[j]!; if (Math.abs(x[j]!) > 1e-4 || Math.abs(y[j]!) > 1e-4) last = q; } else if (q >= total && q < total + join) { on[0][q - total] = x[j]!; on[1][q - total] = y[j]!; } }
    if (o.quiet && i > len && i - last > sr * 0.3) break;
    if (o.onProgress && ++k % 700 === 0) o.onProgress(i / (skip + total));
  }
  for (let i = 0; i < join; i++) { const w = i / join; L[i] = L[i]! * w + on[0][i]! * (1 - w); R[i] = R[i]! * w + on[1][i]! * (1 - w); }
  if (o.seamless || o.track !== undefined) return { sr, l: L, r: R };
  const n = Math.max(len, Math.min(total, last + 2000)), f = Math.min(2000, n); for (let i = 0; i < f; i++) { const g = i / f; L[n - 1 - i]! *= g; R[n - 1 - i]! *= g; } // cut the silence after the last tail
  return { sr, l: L.slice(0, n), r: R.slice(0, n) };
}

/** WAV, 16 or 24 bit. */
export function wav(s: Sample, bits: 16 | 24 = 24): Uint8Array {
  const ch = s.r ? 2 : 1, n = s.l.length, by = bits / 8, size = n * ch * by, b = new Uint8Array(44 + size), d = new DataView(b.buffer), str = (o: number, t: string) => { for (let i = 0; i < 4; i++) b[o + i] = t.charCodeAt(i); };
  str(0, 'RIFF'); d.setUint32(4, 36 + size, true); str(8, 'WAVE'); str(12, 'fmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, ch, true); d.setUint32(24, s.sr, true); d.setUint32(28, s.sr * ch * by, true); d.setUint16(32, ch * by, true); d.setUint16(34, bits, true); str(36, 'data'); d.setUint32(40, size, true);
  const m = bits === 16 ? 32767 : 8388607; let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const x = c ? s.r![i]! : s.l[i]!, v = Math.round(Math.max(-1, Math.min(1, x)) * m); b[o++] = v & 255; b[o++] = (v >> 8) & 255; if (by === 3) b[o++] = (v >> 16) & 255; }
  return b;
}
