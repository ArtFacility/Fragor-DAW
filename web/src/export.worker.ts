import { createEncoder } from 'wasm-media-encoders';
import oggWasm from 'wasm-media-encoders/wasm/ogg?url';
import { hold, overall } from '../../engine/loud.ts';
import { render, wav, type RenderOpts } from '../../engine/render.ts';
import type { Multi, Sample, Song } from '../../engine/types.ts';

export type Job = { formats: ('wav' | 'ogg')[]; quality?: number } & ({ kind: 'song'; song: Song; samples: [string, Sample][]; multis: [string, Multi][]; opts: Omit<RenderOpts, 'onProgress'>; gain?: number } | { kind: 'sample'; s: Sample });
export type Done = { wav?: Uint8Array; ogg?: Uint8Array; seconds: number; peak: number; loud: number };

async function ogg(s: Sample, quality: number): Promise<Uint8Array> {
  const e = await createEncoder('audio/ogg', oggWasm), ch = s.r ? 2 : 1; e.configure({ sampleRate: s.sr, channels: ch, vbrQuality: quality }); const parts: Uint8Array[] = [];
  for (let i = 0; i < s.l.length; i += 8192) { const a = s.l.subarray(i, i + 8192), p = e.encode(ch === 2 ? [a, s.r!.subarray(i, i + 8192)] : [a]); if (p.length) parts.push(p.slice()); }
  const end = e.finalize(); if (end.length) parts.push(end.slice()); const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
onmessage = async ({ data: j }: MessageEvent<Job>) => {
  try {
    let s = j.kind === 'sample' ? j.s : render(j.song, { samples: new Map(j.samples), multis: new Map(j.multis) }, { ...j.opts, onProgress: f => postMessage({ progress: f }) });
    if (j.kind === 'song' && j.gain !== undefined) s = hold(s, j.gain, !!j.opts.seamless);
    let peak = 0; for (const a of [s.l, s.r ?? s.l]) for (const x of a) if (Math.abs(x) > peak) peak = Math.abs(x);
    const done: Done = { seconds: s.l.length / s.sr, peak, loud: j.kind === 'song' ? overall(s) : 0 }; if (j.formats.includes('wav')) done.wav = wav(s, 24); if (j.formats.includes('ogg')) done.ogg = await ogg(s, j.quality ?? 6); postMessage({ done });
  } catch (e) { postMessage({ error: e instanceof Error ? e.message : String(e) }); }
};
