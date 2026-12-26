// Everything that talks to the server, and the browser's own copy of unsaved work.
export interface FileRef { name: string; size: number; sum: string }
export type Kind = 'song' | 'sound' | 'music' | 'sample' | 'inst' | 'preset' | 'pattern'; // inst: recorded, from a SoundFont. preset: an instrument the user saved. pattern: notes with their instruments, see engine/patlib.ts
export interface Item { id: string; kind: Kind; name: string; project: string; tags: string[]; rev: number; created: string; updated: string; deleted?: string; files: FileRef[]; data?: Record<string, any>; away?: boolean } // away: a sound of the session one is a guest in; its file comes over that connection
/** An entry of the to-do list. Those from agents say from which folder. */
export interface Req { id: string; project: string; kind: string; name: string; note: string; max?: number; variations?: number; priority?: number; from: string; status: 'open' | 'done' | 'declined'; item?: string; reply?: string; created: string; updated?: string }
export type Todo = Partial<Pick<Req, 'project' | 'kind' | 'name' | 'note' | 'max' | 'variations' | 'priority' | 'status' | 'item'>>;
/** Small things that follow the user to every computer. projects: names made by hand, which may still be empty. fav and recent hold keys: p:<ready-made>, i:<item>, f:<effect>. */
export interface Prefs { fav?: string[]; recent?: string[]; tips?: string[]; projects?: string[] }
export interface Change { kind?: Kind; rev?: number; name?: string; project?: string; tags?: string[]; data?: unknown; doc?: unknown; files?: string[] }

export type Right = '' | 'view' | 'edit';
/** The way into a session from outside: a join code on a relay, or straight to the host's computer. */
export interface Door { way: 'relay' | 'direct'; invite: string; code?: string; up: boolean; why?: string }
export class SignedOut extends Error { constructor() { super('Your login has run out.'); } }
export class Conflict extends Error { item: Item; constructor(i: Item) { super('Changed in another window.'); this.item = i; } }

async function call<T>(method: string, path: string, body?: BodyInit): Promise<T> {
  let r: Response;
  try { r = await fetch('api/' + path, { method, body: body ?? null, redirect: 'manual', headers: body ? { 'Content-Type': 'application/octet-stream' } : {} }); }
  catch { throw new Error('The server cannot be reached.'); }
  const json = r.headers.get('Content-Type')?.includes('json');
  if (r.type === 'opaqueredirect' || r.status === 401 || (r.ok && !json)) throw new SignedOut();
  if (!json) throw new Error(`The server answered ${r.status}.`);
  const j = await r.json(); if (r.status === 409) throw new Conflict(j.item); if (!r.ok) throw new Error(j.error ?? `The server answered ${r.status}.`); return j;
}
const js = (v: unknown) => JSON.stringify(v);
export const fileUrl = (i: Item, f: FileRef) => `api/items/${i.id}/files/${encodeURIComponent(f.name)}?sum=${f.sum.slice(0, 16)}`;
export const api = {
  library: () => call<{ items: Item[]; requests: Req[]; prefs: Prefs }>('GET', 'library'),
  pref: (name: string, v: unknown) => call<Prefs>('PUT', 'prefs/' + name, js(v)),
  get: (id: string) => call<{ item: Item; doc: any }>('GET', 'items/' + id),
  create: (c: Change) => call<Item>('POST', 'items', js(c)),
  save: (id: string, c: Change) => call<Item>('PUT', 'items/' + id, js(c)),
  remove: (id: string) => call<Item>('DELETE', 'items/' + id),
  restore: (id: string) => call<Item>('POST', `items/${id}/restore`),
  addTodo: (c: Todo) => call<Req>('POST', 'requests', js(c)),
  todo: (id: string, c: Todo) => call<Req>('PUT', 'requests/' + id, js(c)),
  dropTodo: (id: string) => call<unknown>('DELETE', 'requests/' + id),
  /** When older versions of a song are from, in milliseconds. */
  versions: (id: string) => call<number[]>('GET', `items/${id}/versions`),
  keepVersion: (id: string) => call<number[]>('POST', `items/${id}/versions`),
  version: (id: string, at: number) => call<unknown>('GET', `items/${id}/versions/${at}`),
  renameProject: (from: string, to: string) => call<{ items: number }>('POST', 'projects/rename', js({ from, to })),
  /** Opens a session with a song of the library. */
  live: (item: string, name: string, opts: unknown) => call<{ id: string; token: string; key: string }>('POST', 'live', js({ item, name, opts })),
  /** Opens a way into the session for people whose Fragor runs elsewhere. */
  door: (id: string, d: { way: string; address?: string; port?: number; password?: string }) => call<{ door: Door | null }>('POST', `live/${id}/door`, js(d)),
  setRelay: (relay: string) => call<unknown>('PUT', 'settings/relay', js({ relay })),
  // Dedicated servers only.
  setup: (code: string, name: string, password: string) => call<unknown>('POST', 'setup', js({ code, name, password })),
  login: (name: string, password: string) => call<unknown>('POST', 'login', js({ name, password })),
  logout: () => call<unknown>('POST', 'logout', js({})),
  password: (old: string, now: string) => call<unknown>('PUT', 'me/password', js({ old, new: now })),
  people: () => call<{ id: string; name: string; admin?: boolean; off?: boolean }[]>('GET', 'people'),
  addPerson: (name: string, password: string) => call<unknown>('POST', 'people', js({ name, password })),
  setPerson: (id: string, c: { password?: string; admin?: boolean; off?: boolean }) => call<unknown>('PUT', 'people/' + id, js(c)),
  guests: (on: boolean) => call<unknown>('PUT', 'guests', js({ on })),
  shared: (project: string) => call<Record<string, Right>>('GET', 'projects/people?project=' + encodeURIComponent(project)),
  share: (project: string, person: string, right: Right) => call<Record<string, Right>>('PUT', 'projects/people', js({ project, person, right })),
  sessions: () => call<{ id: string; token: string; item: string; song: string; project: string; host: string; here: number; locked: boolean }[]>('GET', 'live'),
  /** Sends a file in 8 MB parts: sites often refuse bodies over 50 MB. */
  async upload(id: string, name: string, data: Uint8Array | Blob, onProgress?: (f: number) => void): Promise<Item> {
    const b = data instanceof Blob ? data : new Blob([data as BlobPart]), key = [...crypto.getRandomValues(new Uint8Array(8))].map(x => x.toString(16).padStart(2, '0')).join(''); let item!: Item;
    for (let o = 0; o < b.size; o += 8 << 20) { item = await call<Item>('PUT', `items/${id}/files/${encodeURIComponent(name)}?key=${key}&offset=${o}&total=${b.size}`, b.slice(o, o + (8 << 20))); onProgress?.(Math.min(1, (o + (8 << 20)) / b.size)); }
    return item;
  },
};
export const fileSafe = (s: string) => s.normalize('NFKD').replace(/[^A-Za-z0-9 _-]/g, '').trim().toLowerCase().replace(/[\s-]+/g, '_').slice(0, 80) || 'untitled';

/** Unsaved work, kept in the browser until the server has it. */
export interface Draft { id: string; rev: number; name: string; project: string; doc: unknown; at: number }
/** A second copy on the same site remembers its own things in the browser: `/fragor/` keeps the plain name. */
export const kept = (name: string) => { const at = location.pathname.split('/')[1] ?? ''; return at === '' || at === 'fragor' || at.includes('.') ? name : `${name}@${at}`; };
const db = new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open(kept('fragor'), 1); r.onupgradeneeded = () => r.result.createObjectStore('drafts', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
db.catch(() => {});
const tx = async <T,>(m: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => { const d = await db; return new Promise((ok, no) => { const r = f(d.transaction('drafts', m).objectStore('drafts')); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); };
export const drafts = { put: (d: Draft) => tx('readwrite', s => s.put(d)), del: (id: string) => tx('readwrite', s => s.delete(id)), get: (id: string) => tx<Draft | undefined>('readonly', s => s.get(id)) };
