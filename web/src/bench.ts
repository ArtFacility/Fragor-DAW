// The state of the Instruments room: the instrument being made, its undo and what it is saved as. The Effects room has the same in room.ts.
import { addSoft, breedMake, hasSoft, KINDS, levelled, MORE, newMake, playMake, type Make } from '../../engine/maker.ts';
import { checked, quickly, startOf, type Picture } from '../../engine/paint.ts';
import { packMulti } from '../../engine/sf2.ts';
import { inst as newInst, whole } from '../../engine/song.ts';
import type { Fx, InstLayer, Instrument, Multi, Sample } from '../../engine/types.ts';
import { api, kept, type Item } from './api.ts';
import { hear, lend, loadSound, multis, noteOff, noteOn, samples } from './audio.ts';
import { finished, instrument } from './painting.ts';
import { doc, go, itemOf, oops, putItem, Store } from './store.ts';

interface Bench { make: Make; name: string; tags: string; color: string; item: string; ch: string; past: Make[]; ahead: Make[]; aside: Make | null; takes: Make[] | null; before: Make[][]; picked: number[]; wild: number; phrase: string; octave: number; at: number } // item: the saved instrument it is. ch: the channel it came from. aside: kept to compare with. at: when it last started sounding
export const bench = new Store<Bench>({ make: newMake('Lead', 4), name: 'Lead', tags: 'lead', color: '#6F9BD6', item: '', ch: '', past: [], ahead: [], aside: null, takes: null, before: [], picked: [], wild: 40, phrase: 'Melody', octave: 4, at: 0 });
const HAND = ['make', 'name', 'tags', 'color', 'item', 'phrase'] as const; let t = 0, wrote: unknown[] = [];
try { const h = JSON.parse(localStorage.getItem(kept('fragor-instrument')) ?? 'null'); if (h) { const { paint, ...m } = h.make, pic = checked(paint), make = { ...m, inst: whole(m.inst), ...(pic ? { paint: pic } : {}) }; playMake(make, 'One note', { samples, multis }); bench.set({ ...h, make }); } } catch { localStorage.removeItem(kept('fragor-instrument')); }
bench.sub(() => { const now = HAND.map(k => bench.v[k]); if (now.every((x, i) => x === wrote[i])) return; wrote = now; clearTimeout(t); t = window.setTimeout(() => { try { localStorage.setItem(kept('fragor-instrument'), JSON.stringify(Object.fromEntries(HAND.map(k => [k, bench.v[k]])))); } catch { /* full: it is only not remembered */ } }, 400); });

let lastKey = '', lastT = 0, seed = Date.now() % 100000;
export const nextSeed = () => ++seed;
/** Counts the instruments that were in hand: a save that ends after another one was started must not claim it. */
export const turn = { n: 0 };
/** Changes the instrument. Edits with the same key within a second are one step of undo. */
export const put = (make: Make, key = '') => { const now = Date.now(); bench.set(b => ({ make, ahead: [], past: key && key === lastKey && now - lastT < 1000 ? b.past : [...b.past.slice(-80), b.make] })); lastKey = key; lastT = now; };
export const undoMake = () => { const { past, make, ahead } = bench.v, n = past.at(-1); if (!n) return; lastKey = ''; bench.set({ make: n, past: past.slice(0, -1), ahead: [...ahead, make] }); hearMake(); };
export const redoMake = () => { const { past, make, ahead } = bench.v, n = ahead.at(-1); if (!n) return; lastKey = ''; bench.set({ make: n, ahead: ahead.slice(0, -1), past: [...past, make] }); hearMake(); };
export const setInst = (f: (i: Instrument) => Instrument, key = '') => put({ ...bench.v.make, inst: f(bench.v.make.inst) }, key);
/** Layer -1 is the first sound; the others are what sounds along with it. */
export const setLayer = (n: number, f: (i: Instrument) => Instrument, key = '') => setInst(i => (n < 0 ? { ...f(i), ...(i.more ? { more: i.more } : {}) } : { ...i, more: i.more!.map((m, j) => (j === n ? { ...m, inst: f(m.inst) } : m)) }), key);
export const setPlace = (n: number, c: Partial<InstLayer>, key = '') => setInst(i => ({ ...i, more: i.more!.map((m, j) => (j === n ? { ...m, ...c } : m)) }), key);
const alike = (i: Instrument) => (hasSoft(bench.v.make.inst) ? addSoft(i) : i); // a new layer has a soft end if the others do
export const addLayer = (l: InstLayer) => setInst(i => ((i.more?.length ?? 0) >= MORE ? i : alike({ ...i, more: [...(i.more ?? []), l] })));
export const dropLayer = (n: number) => setInst(({ more, ...i }) => { const l = more!.filter((_, j) => j !== n); return l.length ? { ...i, more: l } : i; });
/** An instrument of its own from here on: saving must not replace the one that was open. */
export const fresh = (name: string, tags = name.toLowerCase()) => { turn.n++; bench.set({ item: '', ch: '', name, tags, takes: null, before: [], picked: [] }); };
export function start(kind: string) { const m = newMake(kind, nextSeed()); put(levelled(hasSoft(bench.v.make.inst) ? { ...m, inst: addSoft(m.inst) } : m)); fresh(kind); bench.set({ phrase: KINDS[kind]!.phrase }); hearMake(); }
export const brood = (a: Make, b: Make | null) => Array.from({ length: 9 }, () => levelled(breedMake(a, b, nextSeed(), bench.v.wild / 100), { samples, multis }));

/** The phrase as played, made once for each. */
const made = new WeakMap<Make, Map<string, { s: Sample; n: number }>>();
// ---- A painted first sound: its picture is worked out beside the page and lent to the engine under one name ----
const PAINT = '~paint', quick = new WeakMap<Picture, Multi>(), stored = new WeakMap<Picture, string>(); let lent: Picture | undefined, first: Promise<void> = Promise.resolve();
export const isPainted = (m: Make) => !!m.paint && m.inst.sample === PAINT;
function follow() { const { make } = bench.v, p = isPainted(make) ? make.paint : undefined; if (!p || p === lent) return; lent = p; first = new Promise(ok => instrument(p, m => { if (lent === p) { lend(PAINT, m); bench.set(b => ({ make: { ...b.make } })); } ok(); })); }
bench.sub(follow); setTimeout(follow);
/** What a make is heard with: a picture other than the one in hand is worked out for one key. */
const bankOf = (m: Make) => { if (!isPainted(m) || (m.paint === lent && multis.has(PAINT))) return { samples, multis }; let q = quick.get(m.paint!); if (!q) quick.set(m.paint!, (q = quickly('Painted', m.paint!))); return { samples, multis: new Map([...multis, [PAINT, q]]) }; };
export function startPainting() { put({ kind: '', seed: 1, inst: { ...newInst('multi'), sample: PAINT }, fx: [], paint: startOf('Pipe') }); fresh('Painted'); bench.set({ phrase: 'Melody' }); hearMake(); }
/** The library item a picture was put into. */
export const paintItem = (p: Picture) => { const id = stored.get(p); return id && itemOf(id) ? id : ''; };
/** An instrument for a song or the library. A painted one is recorded into the library first, once for each picture. */
export async function real(m: Make, name: string): Promise<Instrument> {
  const i = structuredClone(m.inst); if (!isPainted(m)) return i; const p = m.paint!; let id = paintItem(p); if (!id) { const f = await finished(p); if (!f.zones.length) throw new Error('Nothing is painted yet.'); const it = await api.create({ kind: 'inst', name: `${name} (painted)`, tags: ['painted'], data: { paint: p } }); putItem(await api.upload(it.id, 'instrument.frgi', packMulti(f))); stored.set(p, (id = it.id)); } return { ...i, sample: id };
}
export function soundOf(m: Make, phrase = bench.v.phrase): Sample { let l = made.get(m); if (!l) made.set(m, (l = new Map())); const n = samples.size + multis.size, c = l.get(phrase); if (c?.n === n) return c.s; const s = playMake(m, phrase, bankOf(m), 60, 3); l.set(phrase, { s, n }); return s; }
export const hearSound = (s: Sample) => { bench.set({ at: performance.now() }); void hear(s); };
export const hearMake = (m = bench.v.make) => { if (isPainted(m)) { const mine = m === bench.v.make; follow(); void first.then(() => hearSound(soundOf(mine ? bench.v.make : m))).catch(oops); return; } const id = m.inst.sample; void (id && !samples.has(id) && !multis.has(id) ? loadSound(id) : Promise.resolve()).then(() => hearSound(soundOf(m))).catch(oops); };

// ---- Playing it by hand: the keys on the screen, the letter keys and MIDI keyboards ----
const down = new Map<string, Promise<number>>();
export function pressMake(by: string, key: number, vel = 0.8) { if (down.has(by)) return; const { inst, fx } = bench.v.make; down.set(by, noteOn('', inst.type === 'drum' ? 60 : key, vel, inst, fx)); }
export function releaseMake(by: string) { const id = down.get(by); if (id) { down.delete(by); void id.then(noteOff); } }
export const releaseAll = () => { for (const k of [...down.keys()]) releaseMake(k); };

const guess = (i: Instrument, name: string): string => Object.keys(KINDS).find(k => name.toLowerCase().includes(k.split(' ')[0]!.toLowerCase())) ?? (i.type === 'drum' ? ['Kick', 'Snare', 'Hat', 'Clap', 'Tom and percussion'][i.p.kind ?? 0]! : i.type === 'chip' ? 'Chip' : 'Lead');
/** Takes an instrument into the Instruments room: a ready-made one, one of the user's, or that of a channel (ch). */
export function openMaker(s: { name: string; inst: Instrument; fx?: Fx[] }, item?: Item, ch = '') {
  const mine = item?.kind === 'preset' ? item : undefined, { label: _, ...i } = structuredClone(s.inst), kind = (mine?.data?.make as string | undefined) ?? guess(i, s.name), known = KINDS[kind]; const pic = i.sample ? checked(itemOf(i.sample)?.data?.paint) : null; if (pic) { stored.set(pic, i.sample!); i.sample = PAINT; } put({ kind: known ? kind : '', seed: 1, inst: whole(i), fx: structuredClone(s.fx ?? []), ...(pic ? { paint: pic } : {}) }); fresh(s.name, mine?.tags.join(', ') ?? '');
  bench.set({ item: mine?.id ?? '', ch, color: mine?.data?.color ?? doc.v.song.channels.find(c => c.id === ch)?.color ?? '#6F9BD6', phrase: known?.phrase ?? 'Melody' }); go('instruments'); if (i.sample && !pic) loadSound(i.sample).then(() => bench.set(b => ({ make: { ...b.make } }))).catch(oops);
}
export const SYNTHS = ['sub', 'fm', 'chip', 'drum'] as const;
