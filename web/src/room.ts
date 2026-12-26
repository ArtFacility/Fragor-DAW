// The state of the Effects room: the sound being made, its undo and what it is saved as.
import { useEffect, useRef, useState } from 'react';
import { newKind, sound, variant, type Effect } from '../../engine/effect.ts';
import { safe } from '../../engine/sfx.ts';
import type { Retro } from '../../engine/retro.ts';
import type { Sample } from '../../engine/types.ts';
import type { Item } from './api.ts';
import { loudest } from '../../engine/loud.ts';
import { hear, loadSound, multis, samples } from './audio.ts';
import { kept } from './api.ts';
import { go, lib, oops, Store, toast } from './store.ts';

interface Room { patch: Effect; other: Effect; past: Effect[]; ahead: Effect[]; keep: boolean[]; name: string; project: string; tags: string; item: string; at: number; aside: Effect | null; takes: Effect[] | null; before: Effect[][]; picked: number[]; wild: number } // other: what the other tab holds. at: when it last started sounding. aside: kept to compare with. takes: nine to choose from, before: the nines that led there
const ALL: boolean[] = Array(10).fill(true); let seed = Date.now() % 100000;
export const room = new Store<Room>({ patch: newKind(false, 'Splat', 7), other: newKind(true, 'Coin', 3), past: [], ahead: [], keep: ALL, name: 'Splat', project: '', tags: 'splat', item: '', at: 0, aside: null, takes: null, before: [], picked: [], wild: 40 });
// The sound in hand survives closing the window, saved or not.
const HAND = ['patch', 'other', 'keep', 'name', 'project', 'tags', 'item'] as const; let handT = 0, wrote: unknown[] = [];
try { const h = JSON.parse(localStorage.getItem(kept('fragor-effect')) ?? 'null'); if (h) { for (const k of ['patch', 'other']) if (h[k]?.layers) h[k] = safe(h[k]); sound(h.patch, samples, 44100, multis); room.set(h); } } catch { localStorage.removeItem(kept('fragor-effect')); }
room.sub(() => { const now = HAND.map(k => room.v[k]); if (now.every((x, i) => x === wrote[i])) return; wrote = now; clearTimeout(handT); handT = window.setTimeout(() => { try { localStorage.setItem(kept('fragor-effect'), JSON.stringify(Object.fromEntries(HAND.map(k => [k, room.v[k]])))); } catch { /* full: the sound is only not remembered */ } }, 400); });
lib.sub(() => { if (lib.v.ready && !fetched) { fetched = true; fetchFor(room.v.patch); } }); let fetched = false;
let lastKey = '', lastT = 0;
/** Changes the sound. Edits with the same key within a second are one step of undo. */
export const put = (patch: Effect, key = '') => { const t = Date.now(); room.set(r => ({ patch, ahead: [], past: key && key === lastKey && t - lastT < 1000 ? r.past : [...r.past.slice(-80), r.patch] })); lastKey = key; lastT = t; };
export const undoSound = () => { const { past, patch, ahead } = room.v, n = past.at(-1); if (!n) return; lastKey = ''; room.set({ patch: n, past: past.slice(0, -1), ahead: [...ahead, patch] }); hearNow(); };
export const redoSound = () => { const { past, patch, ahead } = room.v, n = ahead.at(-1); if (!n) return; lastKey = ''; room.set({ patch: n, ahead: ahead.slice(0, -1), past: [...past, patch] }); hearNow(); };
/** Counts the sounds that were in hand: a save that ends after another one was started must not claim it. */
export const hand = { n: 0 };
/** A sound of its own from here on: saving must not replace the one that was open. */
export const fresh = (name: string, tags = name.toLowerCase()) => { hand.n++; room.set({ item: '', name, tags, keep: ALL }); };
/** The same, but it keeps the name of the request it answers. */
export const freshFor = () => { hand.n++; room.set({ item: '' }); };
export const nextSeed = () => ++seed;
/** The finished sound of a patch, made once. */
const made = new WeakMap<Effect, Sample>(), age = new WeakMap<Sample, number>(); let bank = -1, stale = 0; const memo = new WeakMap<Effect, Effect[]>();
export function soundOf(p: Effect): Sample { if (bank !== samples.size + multis.size) { bank = samples.size + multis.size; stale++; } const k = made.get(p); if (k && age.get(k) === stale) return k; const s = sound(p, samples, 44100, multis); made.set(p, s); age.set(s, stale); return s; }

export function variantOf(p: Effect, i: number): Effect { if (!i) return p; let l = memo.get(p); if (!l) memo.set(p, (l = [])); return (l[i] ??= variant(p, i)); }
/** Works things out one after another between frames, so dragging a slider stays smooth. Shows the last results until new ones are there. */
export function useLater<T>(keys: readonly unknown[], n: number, work: (i: number) => T): (T | undefined)[] {
  const was = useRef(keys); if (was.current.length !== keys.length || keys.some((k, i) => k !== was.current[i])) was.current = keys;
  const [out, set] = useState<(T | undefined)[]>([]), now = useRef(work); now.current = work;
  useEffect(() => { let i = 0, t = 0, on = true; const next = () => { if (!on || i >= n) return; const k = i++, v = now.current(k); set(o => { const l = o.slice(0, n); l[k] = v; return l; }); t = window.setTimeout(next); }; t = window.setTimeout(next, 10); return () => { on = false; clearTimeout(t); }; }, [was.current, n]); return out.length > n ? out.slice(0, n) : out;
}
export const hearSound = (s: Sample, g?: number) => { room.set({ at: performance.now() }); void hear(s, g); };
/** Plays the sound set aside, or the one in hand, both as loud as the quieter of the two. */
export function hearBeside(aside: boolean) { const { patch, aside: b } = room.v; if (!b) return; const x = soundOf(patch), y = soundOf(b), lx = loudest(x), ly = loudest(y), low = Math.min(lx, ly); hearSound(aside ? y : x, 0.8 * Math.pow(10, (low - (aside ? ly : lx)) / 20)); }
/** Fetches what a sound plays, then draws it again. */
export function fetchFor(p: Effect) { if ('mode' in p) return; for (const l of p.layers) for (const id of [l.sample, l.inst?.sample]) if (id && !samples.has(id) && !multis.has(id)) loadSound(id).then(() => room.set({ patch: { ...room.v.patch } })).catch(oops); }
export const hearNow = () => hearSound(soundOf(room.v.patch));
/** Opens a saved sound with everything as it was. */
export function openSound(i: Item) {
  const raw = i.data?.patch as Effect | undefined, p = raw && !('mode' in raw) ? safe(raw) : raw; if (!p) { toast('This sound has no recipe to open.', true); return; } lastKey = ''; hand.n++; const r = room.v, was = 'mode' in r.patch, is = 'mode' in p;
  room.set({ patch: p, ...(was !== is ? { other: r.patch } : {}), past: [], ahead: [], takes: null, keep: (i.data!.keep as boolean[]) ?? ALL, name: i.name, project: i.project, tags: i.tags.join(', '), item: i.id }); go('effects');
  fetchFor(p);
}
export function answerRequest(name: string, project: string, count = 0) { hand.n++; room.set(r => ({ name, project, item: '', tags: '', keep: ALL, patch: count ? { ...r.patch, count: Math.min(10, count) } : r.patch })); }
export type { Effect, Retro };
