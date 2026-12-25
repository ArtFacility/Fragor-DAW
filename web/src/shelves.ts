// Everything there is to put on a channel, sorted onto shelves: a main one (Drums) with smaller ones in it (Kicks). The browser panel and the picker both show these.
import { FX } from '../../engine/defs.ts';
import { inst } from '../../engine/song.ts';
import type { Instrument } from '../../engine/types.ts';
import { api, type Item } from './api.ts';
import { hear, loadSound, samples, tap } from './audio.ts';
import { FX_TYPES } from './fxchain.tsx';
import { PRESETS } from './presets.ts';
import { lib, oops, putItem, toast, ui } from './store.ts';
import type { Drag, Sound } from './ui.tsx';

export const itemInst = (i: Item): Instrument => (i.kind === 'preset' ? { ...i.data!.inst, label: i.name } : i.kind === 'inst' ? inst('multi', {}, i.name, i.id) : inst('sample', { ...(i.data?.root ? { root: i.data.root } : {}), ...(i.data?.loop ? { loop: 2 } : {}) }, i.name, i.id));
/** What an item of the library puts on a channel. */
export const itemSound = (i: Item): Sound => ({ name: i.name, inst: itemInst(i), key: 'i:' + i.id, ...(i.kind === 'preset' ? { fx: i.data!.fx, from: i.id } : {}) });
export async function hearItem(i: Item) { if (i.kind === 'preset') { await tap('', 60, 0.8, itemInst(i), 600, i.data!.fx); return; } await loadSound(i.id); if (i.kind === 'inst') await tap('', i.data?.bank === 128 ? 38 : 60, 0.8, itemInst(i), 600); else await hear(samples.get(i.id)!); }
export async function uploadSamples(files: File[], project: string) { for (const f of files) { const ext = f.name.split('.').pop()!.toLowerCase(), i = await api.create({ kind: 'sample', name: f.name.replace(/\.\w+$/, ''), project, tags: [] }); putItem(await api.upload(i.id, `sample.${ext}`, f)); } toast(files.length === 1 ? `"${files[0]!.name}" is in the library.` : `${files.length} samples are in the library.`); }

export interface Entry { key: string; name: string; color: string; drag: Drag; hear?: () => void; item?: Item; words?: string }
export interface Shelf { name: string; icon: string; items: Entry[] }
export interface Main { name: string; icon: string; hue: string; subs: Shelf[]; n: number }

/** Drawings of 14 by 14, as in ui.tsx. */
export const PIC = {
  kick: 'M7 12.500a5.500 5.500 0 100-11 5.500 5.500 0 000 11zM7 8.600a1.600 1.600 0 100-3.200 1.600 1.600 0 000 3.200z', snare: 'M1.500 4.600c0-1.300 2.500-2.200 5.500-2.200s5.500.9 5.500 2.200S10 6.800 7 6.800 1.500 5.900 1.500 4.600zM1.500 4.600v5c0 1.300 2.500 2.200 5.500 2.200s5.500-.9 5.500-2.200v-5M4 6.700v4.800M10 6.700v4.800', hat: 'M1.300 5.400C4 3.800 10 3.800 12.700 5.400M1.300 7.200C4 8.800 10 8.800 12.700 7.200M7 1.500v2.600M7 8.500v4.500', tom: 'M3.500 2h7M3.500 2c-.9 3 0 7.500 1.200 10.500h4.600c1.200-3 2.100-7.500 1.200-10.500M3.200 5h7.600', kit: 'M1.500 9a2.700 1.200 0 105.400 0 2.700 1.200 0 10-5.400 0zM1.500 9v2.500c0 1.600 5.400 1.600 5.400 0V9M10.300 5v8M7.800 5.600C9 4.400 11.600 4.400 12.800 5.600M4.200 7.800V5.500M2 5.500h4.400',
  keys: 'M1.500 3h11v8.500h-11zM5.200 7.500v4M8.800 7.500v4M4.400 3v4.300h1.600V3M8 3v4.300h1.600V3', organ: 'M2 12.500V6.500M4.500 12.500V4M7 12.500V1.500M9.500 12.500V4M12 12.500V6.500M1 12.500h12', bell: 'M7 1.300v1.200M3 10.300c1-1.200 1-2.300 1-4a3 3 0 016 0c0 1.700 0 2.800 1 4zM6 12.500h2',
  guitar: 'M12.800 1.200L8.400 5.600M8.400 5.600c-1-1-2.600-.8-3.100.4-.3.7-.9 1-1.600 1.200-1.900.5-2.500 2.500-1.200 3.900s3.500.8 3.900-1.100c.2-.8.500-1.400 1.200-1.700 1.200-.500 1.800-1.800.8-2.700zM5 9v.1', round: 'M1 7c1.400-6 3.800-6 6 0s4.600 6 6 0', saw: 'M1 10.500L4.700 3.500v7L8.400 3.500v7l3.700-7v7', square: 'M1 10.500h2.500v-7H7v7h3.500v-7H13', steps: 'M1.500 11.500h2.800V9h2.800V6.500h2.800V4h2.800', pluck: 'M1.500 2.500C2 9 5 11.500 12.500 11.500M1.500 2.500v9',
  cloud: 'M4 11.200a2.800 2.800 0 01-.3-5.600 3.600 3.600 0 016.900-.5 3.100 3.100 0 01-.4 6.100z', strings: 'M3 1.500v11M5.700 1.500v11M8.300 1.500v11M11 1.500v11M1 9.500l12-5', choir: 'M5 6.300a2.200 2.200 0 100-4.400 2.200 2.200 0 000 4.400zM1.200 12c0-2.400 1.600-4 3.800-4s3.800 1.600 3.800 4M9.300 2.200a2.200 2.200 0 010 4M10.300 8.200c1.500.5 2.500 1.900 2.500 3.800', waves: 'M1.500 5c1.800-2 3.600-2 5.500 0s3.700 2 5.500 0M1.500 9.500c1.800-2 3.600-2 5.500 0s3.700 2 5.500 0',
  horn: 'M1.200 6.500h7.300M8.500 6.500l4-3.500v7zM3.500 6.500v3.200h3.500V6.500M4.300 4.300v2.200M6.200 4.300v2.200', flute: 'M1.300 11.300L11.300 1.300l1.400 1.400-10 10zM5.600 7.900v.1M7.600 5.900v.1M9.600 3.900v.1', globe: 'M7 12.500a5.500 5.500 0 100-11 5.500 5.500 0 000 11zM1.500 7h11M7 1.500c2.300 2.500 2.300 8.500 0 11M7 1.500c-2.300 2.500-2.300 8.500 0 11', spark: 'M5.500 2l1.200 3.300L10 6.500 6.700 7.700 5.500 11 4.300 7.700 1 6.500l3.300-1.200zM11 1.500v3M9.500 3h3M11.500 9.500v3M10 11h3', bolt: 'M8 1L3 8h3.500L5.800 13 11 6H7.500z', wave: 'M1 7h1.500L3.700 4l1.700 7L7 2l1.700 8.500L10 5.500 11 7h2',
  person: 'M7 6.500a2.600 2.600 0 100-5.200 2.600 2.600 0 000 5.200zM2 13c0-2.800 2-4.700 5-4.700s5 1.900 5 4.700', star: 'M7 1.600l1.700 3.500 3.800.5-2.800 2.700.7 3.800L7 10.300l-3.400 1.800.7-3.800L1.500 5.600l3.800-.5z', clock: 'M7 12.300A5.300 5.300 0 107 1.700a5.300 5.300 0 000 10.600zM7 4v3.200l2 1.300', knob: 'M7 12a5 5 0 100-10 5 5 0 000 10zM7 7l2.300-3', echo: 'M2 3v8M5 4.500v5M8 5.500v3M11 6.300v1.400', funnel: 'M1.500 4h5c3 0 3 7 6 7', plug: 'M4.500 1.500v3M9.500 1.500v3M2.800 4.500h8.400V7a4.200 4.200 0 01-8.400 0zM7 11.200V13',
};
type Pic = keyof typeof PIC;
/** The order of the shelves, and their pictures. What has no place here goes to the end of its main shelf. */
const PLAN: [string, Pic, string, [string, Pic][]][] = [
  ['Drums', 'kick', '#D4A052', [['Kicks', 'kick'], ['Snares and claps', 'snare'], ['Hats and cymbals', 'hat'], ['Toms and percussion', 'tom'], ['Drum kits', 'kit']]],
  ['Bass', 'round', '#6F9BD6', [['Round basses', 'round'], ['Sharp basses', 'saw'], ['Bass guitars', 'guitar']]],
  ['Keys', 'keys', '#7FAE8B', [['Pianos', 'keys'], ['Organs', 'organ'], ['Bells and mallets', 'bell']]],
  ['Guitars', 'guitar', '#D98A78', [['Guitars', 'guitar']]],
  ['Leads', 'saw', '#5FA8A3', [['Leads', 'saw'], ['Plucks', 'pluck']]],
  ['Chiptune', 'square', '#C77FA8', [['Chip leads', 'square'], ['Arpeggios', 'steps'], ['Chip basses', 'round'], ['Chip drums', 'kick']]],
  ['Strings and choir', 'strings', '#A79AE0', [['Strings', 'strings'], ['Ensembles', 'choir'], ['Choir', 'choir']]],
  ['Winds and brass', 'horn', '#B8B06A', [['Brass', 'horn'], ['Reeds', 'flute'], ['Flutes', 'flute']]],
  ['Pads', 'cloud', '#8FB0D9', [['Pads', 'cloud'], ['Drones and textures', 'waves']]],
  ['World', 'globe', '#7FAE8B', [['World', 'globe']]],
];
const BY_NAME: [string, RegExp, string, string][] = [ // group in presets.ts, name, shelf
  ['Drums', /^chip/i, 'Chiptune', 'Chip drums'], ['Drums', /kick|boom/i, 'Drums', 'Kicks'], ['Drums', /snare|clap|rim/i, 'Drums', 'Snares and claps'], ['Drums', /hat|ride/i, 'Drums', 'Hats and cymbals'], ['Drums', /./, 'Drums', 'Toms and percussion'],
  ['Chiptune', /arpeggio|chord/i, 'Chiptune', 'Arpeggios'], ['Chiptune', /bass/i, 'Chiptune', 'Chip basses'], ['Chiptune', /./, 'Chiptune', 'Chip leads'],
  ['Bass', /acid|reese|growl|wall/i, 'Bass', 'Sharp basses'], ['Bass', /./, 'Bass', 'Round basses'],
  ['Leads and keys', /piano|glass|harpsi/i, 'Keys', 'Pianos'], ['Leads and keys', /organ/i, 'Keys', 'Organs'], ['Leads and keys', /bell|music box|marimba|kalimba/i, 'Keys', 'Bells and mallets'], ['Leads and keys', /stab|pluck/i, 'Leads', 'Plucks'], ['Leads and keys', /./, 'Leads', 'Leads'],
  ['Pads and strings', /string/i, 'Strings and choir', 'Strings'], ['Pads and strings', /choir/i, 'Strings and choir', 'Choir'], ['Pads and strings', /brass/i, 'Winds and brass', 'Brass'], ['Pads and strings', /wind/i, 'Winds and brass', 'Flutes'], ['Pads and strings', /drone|shimmer/i, 'Pads', 'Drones and textures'], ['Pads and strings', /./, 'Pads', 'Pads'],
];
/** Where the instruments of a SoundFont go, by the tag they get in soundfonts.tsx. */
const BY_TAG: Record<string, [string, string]> = { piano: ['Keys', 'Pianos'], 'chromatic percussion': ['Keys', 'Bells and mallets'], organ: ['Keys', 'Organs'], guitar: ['Guitars', 'Guitars'], bass: ['Bass', 'Bass guitars'], strings: ['Strings and choir', 'Strings'], ensemble: ['Strings and choir', 'Ensembles'], brass: ['Winds and brass', 'Brass'], reed: ['Winds and brass', 'Reeds'], pipe: ['Winds and brass', 'Flutes'], 'synth lead': ['Leads', 'Leads'], 'synth pad': ['Pads', 'Pads'], 'synth effects': ['Pads', 'Drones and textures'], world: ['World', 'World'], percussive: ['Drums', 'Toms and percussion'], 'sound effects': ['Pads', 'Drones and textures'], 'drum kits': ['Drums', 'Drum kits'] };
const FXS: Record<string, [string, Pic]> = { eq: ['Tone', 'knob'], filter: ['Tone', 'funnel'], comp: ['Level', 'knob'], limit: ['Level', 'knob'], duck: ['Level', 'knob'], dist: ['Dirt', 'saw'], crush: ['Dirt', 'square'], ring: ['Dirt', 'waves'], chorus: ['Movement', 'waves'], flanger: ['Movement', 'waves'], phaser: ['Movement', 'waves'], delay: ['Space', 'echo'], reverb: ['Space', 'cloud'] };

const COL: Record<string, string> = { drum: '#D4A052', chip: '#C77FA8', sub: '#6F9BD6', fm: '#5FA8A3', multi: '#7FAE8B', sample: '#D98A78' };
export const MINE = 'My instruments', EFFECTS = 'Audio effects', FAVS = 'Favourites', RECENT = 'Recently used';
const READY: [string, string, Entry][] = PRESETS.flatMap(g => g.items.map((i): [string, string, Entry] => { const [, , a, b] = BY_NAME.find(([q, re]) => q === g.group && re.test(i.name))!; return [a, b, { key: 'p:' + i.name, name: i.name, words: g.group, color: COL[i.inst.type]!, drag: { kind: 'inst', name: i.name, inst: i.inst, key: 'p:' + i.name }, hear: () => void tap('', a === 'Bass' ? 40 : 60, 0.8, i.inst, 450) }]; }));
const FX_ENTRIES: [string, Entry][] = FX_TYPES.map(t => [FXS[t]?.[0] ?? 'Tone', { key: 'f:' + t, name: FX[t].name, color: '#C6B5EE', drag: { kind: 'fx', type: t } }]);
const ofItem = (i: Item): Entry => ({ key: 'i:' + i.id, name: i.name, item: i, words: i.tags.join(' '), color: i.data?.color ?? COL[itemInst(i).type]!, drag: { kind: 'inst', ...itemSound(i) }, hear: () => void hearItem(i).catch(oops) });
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** Sorts entries onto smaller shelves by a name each gets, "Others" last. */
function shelve(l: Item[], of: (i: Item) => string, icon: string): Shelf[] { const m = new Map<string, Entry[]>(); for (const i of l) { const k = of(i); m.set(k, [...(m.get(k) ?? []), ofItem(i)]); } return [...m].sort(([a], [b]) => +(a === 'Others') - +(b === 'Others') || a.localeCompare(b)).map(([name, items]) => ({ name, icon, items })); }
function build(items: Item[], proj: string | null, wide: boolean, fav: string[], recent: string[], effects: boolean): { mains: Main[]; all: Map<string, Entry>; far: number } {
  const ok = items.filter(i => !i.deleted && (i.kind === 'preset' ? i.data?.inst : i.files.length)), of = (k: Item['kind']) => ok.filter(i => i.kind === k), here = (l: Item[]) => (proj === null || wide ? l : l.filter(i => !i.project || i.project === proj)), put = new Map<string, Entry[]>(), at = (a: string, b: string, e: Entry) => { const k = a + '/' + b; put.set(k, [...(put.get(k) ?? []), e]); };
  for (const [a, b, e] of READY) at(a, b, e); for (const i of of('inst').filter(i => i.data?.plugin).sort((a, b) => a.name.localeCompare(b.name))) at('Plugins', i.data!.plugin.name, ofItem(i)); for (const i of of('inst').filter(i => !i.data?.plugin).sort((a, b) => (a.data?.bank ?? 0) * 128 + (a.data?.prog ?? 0) - (b.data?.bank ?? 0) * 128 - (b.data?.prog ?? 0))) at(...(BY_TAG[i.tags[0] ?? ''] ?? ['World', 'Others'] as const), ofItem(i));
  const main = (name: string, icon: Pic, hue: string, subs: Shelf[]): Main => { const l = subs.filter(s => s.items.length); return { name, icon: PIC[icon], hue, subs: l, n: l.reduce((a, s) => a + s.items.length, 0) }; }, tag = (i: Item) => { const t = i.tags.find(Boolean); return t ? cap(t) : 'Others'; };
  const mine = of('preset').sort((a, b) => a.name.localeCompare(b.name)), fxs = [...new Set(FX_ENTRIES.map(x => x[0]))], base = [main(MINE, 'person', '#C6B5EE', shelve(mine, tag, PIC.person)), ...PLAN.map(([n, p, hue, subs]) => main(n, p, hue, [...subs.map(([s, i]) => ({ name: s, icon: PIC[i], items: put.get(n + '/' + s) ?? [] })), { name: 'Others', icon: PIC[p], items: put.get(n + '/Others') ?? [] }])),
    main('Plugins', 'plug', '#7FC6D9', [...put.keys()].filter(k => k.startsWith('Plugins/')).sort().map(k => ({ name: k.slice(8), icon: PIC.plug, items: put.get(k)! }))), main('Effects room', 'bolt', '#E47FA6', shelve(here(of('sound')), tag, PIC.bolt)), main('Samples', 'wave', '#D98A78', shelve(here(of('sample')), i => i.project || 'Others', PIC.wave)), ...(effects ? [main(EFFECTS, 'knob', '#C6B5EE', fxs.map(s => ({ name: s, icon: PIC[Object.values(FXS).find(x => x[0] === s)![1]], items: FX_ENTRIES.filter(x => x[0] === s).map(x => x[1]) })))] : [])];
  const all = new Map(base.flatMap(m => m.subs.flatMap(s => s.items.map(e => [e.key, e] as const)))), known = (l: string[]) => l.flatMap(k => all.get(k) ?? []);
  return { all, far: proj === null ? 0 : ok.filter(i => (i.kind === 'sound' || i.kind === 'sample') && i.project && i.project !== proj).length, mains: [main(FAVS, 'star', '#C6B5EE', [{ name: FAVS, icon: PIC.star, items: known(fav) }]), main(RECENT, 'clock', '#A9A59C', [{ name: RECENT, icon: PIC.clock, items: known(recent) }]), ...base].filter(m => m.n) };
}
let last: { k: unknown[]; v: ReturnType<typeof build> } | null = null; const NO: string[] = [];
/** All shelves with something on them. effects: also the audio effects. */
export function useShelves(effects: boolean) {
  const items = lib.use(l => l.items), prefs = lib.use(l => l.prefs), proj = ui.use(u => u.project), wide = ui.use(u => u.elsewhere), k = [items, proj, wide, prefs.fav ?? NO, prefs.recent ?? NO, effects] as const;
  if (!last || last.k.some((x, i) => x !== k[i])) last = { k: [...k], v: build(...(k as unknown as Parameters<typeof build>)) }; return last.v;
}
/** Whether every word searched for is in the name, the tags or the shelves of a sound. */
export const hit = (q: string, e: Entry, m: Main, s: Shelf) => { const t = `${e.name} ${m.name} ${s.name} ${e.words ?? ''}`.toLowerCase(); return q.toLowerCase().split(' ').every(w => t.includes(w)); };
