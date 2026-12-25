// One person's view of a song that others edit too: their undo, and their changes that the server has not confirmed yet.
import { apply, compact, diff, type Step } from './ops.ts';
import type { Song } from './types.ts';

interface Snap { song: Song; at: number } // at: how many changes of others it has seen
/** Undo and redo. A snapshot is the song before a step; what others did since is applied to it when it is needed. */
export class History {
  private past: Snap[] = []; private ahead: Snap[] = []; private others: Step[][] = [];
  get canUndo() { return this.past.length > 0; } get canRedo() { return this.ahead.length > 0; }
  clear() { this.past = []; this.ahead = []; this.others = []; }
  /** Remembers the song as it was before a new step. */
  remember(song: Song) { this.past.push({ song, at: this.others.length }); if (this.past.length > 200) this.past.shift(); this.ahead = []; }
  forgetRedo() { this.ahead = []; }
  /** Somebody else changed the song. */
  foreign(steps: Step[]) { if (this.past.length || this.ahead.length) this.others.push(steps); }
  /** The song before the last step, with what others did since. */
  before(): Song | undefined { const s = this.past.at(-1); return s && this.fresh(s); }
  private fresh = (s: Snap) => this.others.slice(s.at).reduce(apply, s.song);
  private go(from: Snap[], to: Snap[], cur: Song): { song: Song; kept: boolean } | null {
    for (let s; (s = from.pop()); ) {
      const since = this.others.slice(s.at); let kept = false;
      const steps = diff(cur, this.fresh(s)).filter(o => { if (o[0] !== 'del' || !touched(since, o[1].split('/').at(-1)!)) return true; kept = true; return false; });
      const song = since.length ? apply(cur, steps) : s.song; if (song === cur && !kept) continue; // nothing left of this step
      to.push({ song: cur, at: this.others.length }); return { song, kept };
    }
    return null;
  }
  /** kept: something of the step stays, because somebody else has worked on it. */
  undo(cur: Song) { return this.go(this.past, this.ahead, cur); }
  redo(cur: Song) { return this.go(this.ahead, this.past, cur); }
  /** Takes back the last step without a way to redo it. */
  drop(cur: Song) { const s = this.before(); this.past.pop(); return s ?? cur; }
}
/** Whether any of these changes worked on or used the thing with this id. */
const touched = (l: Step[][], id: string) => l.some(b => b.some(o => o[1].split('/').includes(id) || (o.length > 2 && JSON.stringify(o[2])?.includes(`"${id}"`))));

export interface Batch { n: number; steps: Step[]; sent: boolean }
/** Keeps this copy of the song in step with the server's: base is what the server has, pending what it has yet to confirm. */
export class Replica {
  base: Song; pending: Batch[] = []; private n: number;
  constructor(song: Song, n = 0) { this.base = song; this.n = n; }
  /** A change made here. Changes that were not sent yet travel together. */
  local(old: Song, now: Song): Step[] {
    const steps = diff(old, now); if (!steps.length) return steps; const last = this.pending.at(-1);
    if (last && !last.sent) last.steps = compact([...last.steps, ...steps]); else this.pending.push({ n: ++this.n, steps, sent: false }); return steps;
  }
  /** What is to be sent now. */
  outgoing(): Batch[] { const l = this.pending.filter(b => !b.sent); for (const b of l) b.sent = true; return l; }
  private replay = () => this.pending.reduce((s, b) => apply(s, b.steps), this.base);
  /** The server put somebody else's change in line. Returns the song as it is now. */
  foreign(steps: Step[]): Song { this.base = apply(this.base, steps); return this.replay(); }
  /** The server put our change in line. */
  mine(n: number, cur: Song): Song { while (this.pending[0] && this.pending[0].n <= n) this.base = apply(this.base, this.pending.shift()!.steps); if (!this.pending.length) this.base = cur; return cur; }
  /** The server refused a change: it is taken back here. */
  refused(n: number): Song { this.pending = this.pending.filter(b => b.n !== n); return this.replay(); }
  /** After a dropout: song is what the server has now, n our last change in it. Gives the new song and what others did meanwhile. */
  resume(song: Song, n: number): { song: Song; missed: Step[] } {
    while (this.pending[0] && this.pending[0].n <= n) this.base = apply(this.base, this.pending.shift()!.steps); const missed = diff(this.base, song);
    this.base = song; for (const b of this.pending) b.sent = false; return { song: this.replay(), missed };
  }
}
