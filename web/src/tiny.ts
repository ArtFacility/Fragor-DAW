import { useSyncExternalStore } from 'react';

/** A tiny store: components re-render when the part they pick changes. */
export class Store<T> {
  v: T; private subs = new Set<() => void>();
  constructor(v: T) { this.v = v; }
  set(p: Partial<T> | ((v: T) => Partial<T>)) { this.v = { ...this.v, ...(typeof p === 'function' ? p(this.v) : p) }; for (const f of this.subs) f(); }
  sub = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  use<R>(pick: (v: T) => R): R { return useSyncExternalStore(this.sub, () => pick(this.v)); }
}
