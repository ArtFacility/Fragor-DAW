// Which kind of Fragor this page talks to: the app, a dedicated server with accounts, a relay, or one behind another login.
import { lib } from './store.ts';
import { Store } from './tiny.ts';

export interface Settings { relay: string; password: boolean; address: string; port: number; way: string }
export interface About { mode: 'plain' | 'app' | 'server' | 'relay'; version: string; settings?: Settings; setup?: boolean; guests?: boolean; user?: { id: string; name: string; admin?: boolean }; projects?: Record<string, 'own' | 'edit' | 'view'> }
export const about = new Store<{ v: About; known: boolean; guest: boolean }>({ v: { mode: 'plain', version: '' }, known: false, guest: false }); // guest: comes in with an invite only, without an account
/** Somebody without a library here: on a relay's page, or on a server without an account. */
export const visiting = () => about.v.v.mode === 'relay' || about.v.guest;
export async function learn() {
  try { const r = await fetch('api/about', { redirect: 'manual' }); if (r.ok && r.headers.get('Content-Type')?.includes('json')) { const v = await r.json() as About; about.set({ v, known: true }); if (visiting()) lib.set({ ready: true }); if (v.mode === 'app') stay(); return; } } catch { /* the page says so when it loads the library */ }
  about.set({ known: true });
}
/** The app stops when its last page has gone; this connection tells it that there is one. */
let line: EventSource | null = null; function stay() { line ??= new EventSource('api/alive'); }
/** What the user may do with a project. Without accounts, everything. */
export const rightIn = (p: string) => { const a = about.v.v; return a.mode !== 'server' || !p ? 'own' : a.projects?.[p] ?? 'own'; };
