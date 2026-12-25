// Measures every ready-made sound and prints the gains that make them equally loud, for GAIN in web/src/presets.ts. Run after changing one: node tools/level-presets.ts
import { loudest } from '../engine/loud.ts';
import { render } from '../engine/render.ts';
import { channel, newSong, pattern, track } from '../engine/song.ts';
import type { Instrument, Sample } from '../engine/types.ts';
import { PRESETS } from '../web/src/presets.ts';

/** What a sound should measure: drums keep their natural places, a hat is not as loud as a kick. */
export function want(group: string, name: string): number { if (group !== 'Drums') return group === 'Bass' ? -19 : -21; return /kick|boom/i.test(name) ? -15 : /hat|shaker|ride/i.test(name) ? -24 : /snare|clap|noise/i.test(name) ? -18 : -19; }
export const keyOf = (group: string, name: string) => (group === 'Bass' || /bass/i.test(name) ? 40 : 60);
export function play(i: Instrument, k: number, d = 4): Sample { const s = newSong('x'), c = channel('c', i, '#fff'), p = pattern('p', '#fff', 16, { [c.id]: [{ t: 0, d, k, v: 0.8 }] }, 'p'), t = track('t', '#fff'); t.clips = [{ id: 'c', p: 'p', t: 0, l: 16, o: 0 }]; return render({ ...s, channels: [c], patterns: [p], tracks: [t], sends: [], master: { name: 'm', vol: 1, fx: [] } }, { samples: new Map(), multis: new Map() }, { mode: { kind: 'range', from: 0, to: 16 }, tail: 3 }); }
if (process.argv[1]?.includes('level-presets')) { const o: Record<string, number> = {}; for (const g of PRESETS) for (const x of g.items) { const { gain: _, ...i } = x.inst, now = loudest(play(i, keyOf(g.group, x.name))); o[x.name] = +Math.min(6, Math.pow(10, (want(g.group, x.name) - now) / 20)).toFixed(2); console.error(g.group.padEnd(18), x.name.padEnd(18), now.toFixed(1), o[x.name]); } console.log(Object.entries(o).map(([k, v]) => `'${k}': ${v}`).join(', ')); }
