import ExportWorker from './export.worker.ts?worker';
import type { RenderOpts } from '../../engine/render.ts';
import type { Sample, Song } from '../../engine/types.ts';
import { loadSound, multis, samples } from './audio.ts';
import type { Done, Job } from './export.worker.ts';

function run(j: Job, onProgress?: (f: number) => void): Promise<Done> {
  return new Promise((ok, no) => { const w = new ExportWorker(), end = (f: () => void) => { w.terminate(); f(); }; w.onmessage = ({ data: m }) => { if (m.done) end(() => ok(m.done)); else if (m.error) end(() => no(new Error(m.error))); else onProgress?.(m.progress); }; w.onerror = e => end(() => no(new Error('The export failed: ' + (e.message || 'the worker could not start')))); w.postMessage(j); });
}
export const encode = (s: Sample, formats: ('wav' | 'ogg')[]) => run({ kind: 'sample', s, formats, quality: 7 });
export async function renderSong(song: Song, opts: Omit<RenderOpts, 'onProgress'>, formats: ('wav' | 'ogg')[], onProgress?: (f: number) => void, gain?: number): Promise<Done> {
  const ids = [...new Set(song.channels.map(c => c.inst.sample).filter((x): x is string => !!x))]; await Promise.all(ids.map(id => loadSound(id)));
  return run({ kind: 'song', song, opts, formats, ...(gain === undefined ? {} : { gain }), samples: ids.flatMap(i => (samples.has(i) ? [[i, samples.get(i)!] as [string, Sample]] : [])), multis: ids.flatMap(i => (multis.has(i) ? [[i, multis.get(i)!] as [string, NonNullable<ReturnType<typeof multis.get>>]] : [])) }, onProgress);
}
