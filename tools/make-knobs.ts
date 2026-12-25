// Writes server/knobs.json: the range of every knob, for the server's check of what guests send. Run it after changing engine/defs.ts.
//   node tools/make-knobs.ts
import { writeFileSync } from 'node:fs';
import { FX, INST } from '../engine/defs.ts';

const of = (g: Record<string, { defs: { k: string; min: number; max: number }[] }>) => Object.fromEntries(Object.entries(g).map(([t, x]) => [t, Object.fromEntries(x.defs.map(d => [d.k, [d.min, d.max]]))]));
export const knobs = () => JSON.stringify({ inst: of(INST), fx: of(FX) }) + '\n';
if (process.argv[1]?.endsWith('make-knobs.ts')) writeFileSync(new URL('../server/knobs.json', import.meta.url), knobs());
