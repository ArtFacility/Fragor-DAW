// A change to a song as a list of small steps, so that several people can edit it at once. diff() finds the steps between
// two versions of a song, apply() carries them out. server/ops.go does the same; engine/fixtures/ops.json keeps them alike.
// The rules are in docs/MULTIPLAYER.md, section 3.
import { uid } from './song.ts';
import type { AutoClip, Clip, Note, Pattern, Song } from './types.ts';

/** Paths are ids and names with slashes between: tracks/<id>/clips/<id>/t. after: the id of the entry before it, '' for the first place, none for the last. */
export type Step = ['set', path: string, value: unknown] | ['del', path: string] | ['ins', list: string, item: Item, after?: string] | ['mov', path: string, after: string]
  | ['new', list: string] | ['trim', list: string]; // new and trim: the note list of a channel in a pattern, made empty, and removed if empty
type Item = { id: string; [k: string]: unknown };
type Obj = Record<string, unknown>;

const TOP = ['channels', 'patterns', 'tracks', 'autos', 'sections', 'marks'], ONE = ['channels', 'patterns', 'tracks'];
/** Whether this is a list whose entries have ids. Known from the path, since an empty list does not show it. */
const keyed = (p: string[]) => (p.length === 1 ? TOP.includes(p[0]!) : p.at(-1) === 'fx' ? p.length < 4 : p.length === 3 ? (p[0] === 'tracks' && p[2] === 'clips') || (p[0] === 'autos' && p[2] === 'pts') : isNotes(p));
const isNotes = (p: string[]) => p.length === 4 && p[0] === 'patterns' && p[2] === 'notes';
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null;
/** Where an entry is in a list: by its id, or by its number if the entries have none. */
const place = (l: unknown[], k: string) => { const i = l.findIndex(x => isObj(x) && x.id === k); return i >= 0 ? i : /^\d{1,4}$/.test(k) && +k < l.length && !(isObj(l[+k]) && 'id' in (l[+k] as Obj)) ? +k : -1; };
/** The effects of what automation points at: ch/<id>, tr/<id>, send/<n> or master. */
const fxOf = (s: Song, at: string) => { const [k, id] = at.split('/'); return (k === 'ch' ? s.channels.find(c => c.id === id) : k === 'tr' ? s.tracks.find(t => t.id === id) : k === 'send' ? s.sends[+id!] : k === 'master' ? s.master : undefined)?.fx; };
/** Whether the channel, track or effect that a lane steers is there. */
const steers = (s: Song, target: string) => { const t = target.split('/'), l = fxOf(s, target), r = t.slice(t[0] === 'master' ? 1 : 2); return !!l && (r[0] !== 'fx' || l.some(f => f.id === r[1])); };
/** What automation calls the chain of effects at a path. */
const chain = (p: string[]) => (p[0] === 'channels' ? `ch/${p[1]}` : p[0] === 'tracks' ? `tr/${p[1]}` : p[0] === 'sends' ? `send/${p[1]}` : 'master');

// ---- Applying ----

/** Copies only what is on the way to a change; everything else stays the same object. */
function at(node: unknown, p: string[], i: number, f: (x: unknown) => unknown): unknown {
  if (i === p.length) return f(node); if (!isObj(node)) return node;
  const list = Array.isArray(node), k = list ? place(node, p[i]!) : p[i]!; if (list ? k === -1 : !Object.hasOwn(node, k)) return node;
  const old = (node as Obj)[k], now = at(old, p, i + 1, f); if (now === old) return node;
  const copy = list ? node.slice() : { ...node }; (copy as Obj)[k] = now; return copy;
}
const change = <T>(s: Song, p: string[], f: (x: T) => T): Song => at(s, p, 0, x => f(x as T)) as Song;
const filter = <T>(l: T[], f: (x: T) => boolean) => (l.every(f) ? l : l.filter(f));
const without = (o: Obj, k: string) => { if (!Object.hasOwn(o, k)) return o; const { [k]: _, ...rest } = o; return rest; };
const put = (l: Item[], x: Item, after?: string) => { const i = after === undefined ? l.length : after === '' ? 0 : l.findIndex(y => y.id === after) + 1 || l.length; return [...l.slice(0, i), x, ...l.slice(i)]; };
const dropAutos = (s: Song, prefix: string): Song => { const autos = filter(s.autos, a => !a.target.startsWith(prefix)); return autos === s.autos ? s : { ...s, autos }; };

function step(s: Song, o: Step): Song {
  const p = o[1].split('/'), key = p.at(-1)!, up = p.slice(0, -1);
  switch (o[0]) {
    case 'set': {
      const v = o[2], n = change<Obj | unknown[]>(s, up, x => {
        if (Array.isArray(x)) { const i = keyed(up) ? -1 : place(x, key); if (i < 0 || x[i] === v) return x; const c = x.slice(); c[i] = v; return c; }
        return !isObj(x) || x[key] === v || keyed(p) ? x : { ...x, [key]: v };
      });
      return p[0] === 'autos' && p[2] === 'pts' && key === 'x' ? inOrder(n, p) : n;
    }
    case 'del': {
      if (!keyed(up)) return change<Obj>(s, up, x => (isObj(x) && !Array.isArray(x) && !keyed(p) ? without(x, key) : x));
      if (up.length === 1 && ONE.includes(p[0]!) && (s[p[0] as 'tracks']?.length ?? 0) < 2) return s;
      const n = change<Item[]>(s, up, l => filter(l, x => x.id !== key)); if (n === s) return s;
      if (up.length === 1 && p[0] === 'patterns') return clips(n, c => c.p !== key);
      if (up.length === 1 && p[0] === 'channels') { const patterns = n.patterns.map(q => (Object.hasOwn(q.notes, key) ? { ...q, notes: without(q.notes, key) as Pattern['notes'] } : q)); return dropAutos({ ...n, patterns }, `ch/${key}/`); }
      if (up.length === 1 && p[0] === 'tracks') return dropAutos(n, `tr/${key}/`);
      return up.at(-1) === 'fx' ? dropAutos(n, `${chain(up)}/fx/${key}/`) : n;
    }
    case 'ins': {
      let x = o[2], t = s; if (!keyed(p)) return s;
      if (p[0] === 'patterns' && p.length === 1) { const gone = Object.keys(x.notes as Obj).filter(c => !s.channels.some(y => y.id === c)); if (gone.length) x = { ...x, notes: gone.reduce(without, x.notes as Obj) }; } // of channels deleted meanwhile
      if (p[0] === 'tracks' && p.length === 1) { const here = new Set(s.tracks.flatMap(t => t.clips.map(c => c.id))), l = x.clips as Clip[], ok = l.filter(c => !here.has(c.id) && s.patterns.some(q => q.id === c.p)); if (ok.length < l.length) x = { ...x, clips: ok }; } // a track that comes back: its clips may have moved on
      if (isNotes(p)) {
        const q = s.patterns.find(q => q.id === p[1]); if (!q || !s.channels.some(c => c.id === p[3]) || q.notes[p[3]!]?.some(n => n.id === x.id)) return s;
        const notes: Obj = {}; for (const [c, l] of Object.entries(q.notes)) notes[c] = filter(l, n => n.id !== x.id); notes[p[3]!] = put((notes[p[3]!] ?? []) as Item[], x, o[3]); return change<Pattern>(s, p.slice(0, 2), q => ({ ...q, notes: notes as Pattern['notes'] }));
      }
      if (p[2] === 'clips') { if (!s.patterns.some(q => q.id === x.p) || !s.tracks.some(q => q.id === p[1])) return s; if (s.tracks.find(q => q.id === p[1])!.clips.some(c => c.id === x.id)) return s; t = clips(s, c => c.id !== x.id); }
      if (p[0] === 'autos' && p.length === 1 && !steers(s, x.target as string)) return s;
      if (p[0] === 'marks' && !t.marks) t = { ...t, marks: [] };
      const n = change<Item[]>(t, p, l => (l.some(y => y.id === x.id) ? l : put(l, x, o[3]))); return p[2] === 'pts' ? inOrder(n, p) : n;
    }
    case 'mov': return change<Item[]>(s, up, l => { const x = keyed(up) && l.find(y => y.id === key); return x && o[2] !== key ? put(l.filter(y => y !== x), x, o[2]) : l; });
    case 'new': return isNotes(p) && s.channels.some(c => c.id === key) ? change<Obj>(s, up, x => (Object.hasOwn(x, key) ? x : { ...x, [key]: [] })) : s;
    case 'trim': return isNotes(p) ? change<Obj>(s, up, x => ((x[key] as unknown[] | undefined)?.length === 0 ? without(x, key) : x)) : s;
  }
}
const clips = (s: Song, f: (c: Clip) => boolean): Song => { const tracks = s.tracks.map(t => { const l = filter(t.clips, f); return l === t.clips ? t : { ...t, clips: l }; }); return tracks.every((t, i) => t === s.tracks[i]) ? s : { ...s, tracks }; };
/** The points of an automation clip run from left to right. */
const inOrder = (s: Song, p: string[]) => change<AutoClip['pts']>(s, p.slice(0, 3), l => (l.every((x, i) => !i || l[i - 1]!.x <= x.x) ? l : [...l].sort((a, b) => a.x - b.x)));
export const apply = (s: Song, steps: Step[]): Song => steps.reduce(step, s);

// ---- Comparing ----

const plain = (x: unknown) => !isObj(x) || (!Array.isArray(x) && !('id' in x));
/** The steps from a to b. Parts that are the same object are skipped, so one edit costs little even in a long song. */
export function diff(a: Song, b: Song): Step[] {
  const out: Step[] = [], ids = (l: { id: string }[] = []) => new Set(l.map(x => x.id)), pats = ids(b.patterns), chans = ids(b.channels);
  /** Whether an entry goes by itself when what it belongs to is deleted. */
  const follows = (p: string[], x: Obj) => {
    if (p[2] === 'clips') return !pats.has(x.p as string); return p[0] === 'autos' && p.length === 1 && steers(a, x.target as string) && !steers(b, x.target as string);
  };
  const clipsBefore = new Set(a.tracks === b.tracks ? [] : a.tracks.flatMap(t => t.clips.map(c => c.id)));
  const add = (path: string, i: Item, prev?: string) => {
    const l = path === 'tracks' ? (i.clips as Clip[]) : [], moved = l.some(c => clipsBefore.has(c.id)); // clips that move to a new track follow it one by one
    out.push(prev === undefined ? ['ins', path, i] : ['ins', path, moved ? { ...i, clips: [] } : i, prev]); if (moved) for (const c of l) out.push(['ins', `tracks/${i.id}/clips`, c as unknown as Item]);
  };
  const list = (x: Item[], y: Item[], p: string[]) => {
    if (x === y) return; const path = p.join('/'), old = new Map(x.map(i => [i.id, i])), now = ids(y), loose = isNotes(p) || p[2] === 'pts'; // loose: their order means nothing, or follows from their values
    const l = x.filter(i => now.has(i.id)).map(i => i.id); y.forEach((i, n) => {
      const was = old.get(i.id), prev = n ? y[n - 1]!.id : ''; if (was) { if (was !== i) walk(was, i, [...p, i.id]); } else { add(path, i, isNotes(p) ? undefined : prev); if (!loose) l.splice(n, 0, i.id); return; }
      if (loose) return; while (l[n] !== i.id) { const gone = l[n]!; if (l[n + 1] === i.id) { let j = y.findIndex(z => z.id === gone) - 1; while (!l.includes(y[j]!.id)) j--; const before = y[j]!.id; // the nearest one before it that is there already
          out.push(['mov', `${path}/${gone}`, before]); l.splice(n, 1); l.splice(l.indexOf(before) + 1, 0, gone); } else { out.push(['mov', `${path}/${i.id}`, prev]); l.splice(l.indexOf(i.id), 1); l.splice(n, 0, i.id); } }
    });
    for (const i of x) if (!now.has(i.id) && !follows(p, i)) out.push(['del', `${path}/${i.id}`]);
  };
  const walk = (x: Obj, y: Obj, p: string[]) => {
    if (x === y) return; const inNotes = p.length === 3 && p[0] === 'patterns' && p[2] === 'notes';
    for (const k of p.length ? Object.keys(y) : ORDER.filter(k => (y as Obj)[k] !== undefined)) {
      const u = x[k], v = y[k], q = [...p, k]; if (u === v || v === undefined) continue; const path = q.join('/');
      if (keyed(q)) { if (inNotes && u === undefined && !(v as []).length) out.push(['new', path]); list((u ?? []) as Item[], v as Item[], q); continue; }
      if (!isObj(u) || !isObj(v) || (k === 'inst' && u.type !== v.type)) { out.push(['set', path, v]); continue; }
      if (Array.isArray(u) && Array.isArray(v)) { if (u.length === v.length && v.every(plain)) v.forEach((e, i) => { if (isObj(e) && isObj(u[i])) walk(u[i] as Obj, e, [...q, String(i)]); else if (e !== u[i]) out.push(['set', `${path}/${i}`, e]); }); else out.push(['set', path, v]); continue; }
      walk(u, v, q);
    }
    if (!p.length) { for (const k of ORDER) if (x[k] !== undefined && y[k] === undefined) { if (keyed([k])) list(x[k] as Item[], [], [k]); else out.push(['del', k]); } return; }
    for (const k of Object.keys(x)) if (x[k] !== undefined && y[k] === undefined) {
      const path = [...p, k].join('/'); if (!inNotes) { out.push(['del', path]); continue; } if (!chans.has(k)) continue;
      for (const n of x[k] as Note[]) out.push(['del', `${path}/${n.id}`]); out.push(['trim', path]);
    }
  };
  walk(a as unknown as Obj, b as unknown as Obj, []); return out;
}
/** What others build on comes first: a clip needs its pattern, automation its track. */
const ORDER = ['name', 'project', 'bpm', 'swing', 'key', 'scale', 'channels', 'patterns', 'tracks', 'sends', 'master', 'autos', 'sections', 'pads', 'marks'];

/** Leaves out values that a later step of the same change replaces, so a drag sends only where it got to. */
export function compact(l: Step[]): Step[] {
  const later = new Set<string>(), out: Step[] = [];
  for (let i = l.length - 1; i >= 0; i--) { const o = l[i]!; if (o[0] !== 'set') later.clear(); else if (later.has(o[1])) continue; else later.add(o[1]); out.push(o); }
  return out.reverse();
}

// ---- Ids for notes and automation points ----

/** Gives every note and point an id that is its own within its pattern or clip. Untouched parts of was are not looked at again. */
export function withIds(s: Song, was?: Song): Song {
  const known = new Set<unknown>(was ? [...was.patterns, ...was.autos] : []);
  const own = <T extends { id?: string }>(l: T[], seen: Set<string>) => { let same = true; const o = l.map(n => { if (n.id && !seen.has(n.id)) { seen.add(n.id); return n; } same = false; const id = uid(); seen.add(id); return { ...n, id }; }); return same ? l : o; };
  const patterns = s.patterns.map(p => { if (known.has(p)) return p; const seen = new Set<string>(); let same = true; const notes = Object.fromEntries(Object.entries(p.notes).map(([c, l]) => { const o = own(l, seen); if (o !== l) same = false; return [c, o]; })); return same ? p : { ...p, notes }; });
  const autos = s.autos.map(a => { if (known.has(a)) return a; const pts = own(a.pts, new Set()); return pts === a.pts ? a : { ...a, pts }; });
  return patterns.every((p, i) => p === s.patterns[i]) && autos.every((a, i) => a === s.autos[i]) ? s : { ...s, patterns, autos };
}
