// The sound engine: sequencer, voices, channel and track effects, sends, master. It knows nothing of the browser, so
// the same code plays live in an AudioWorklet, exports in a Web Worker and runs in Node for the tests.
import { defOf, fromUnit } from './defs.ts';
import { makeFx, type FxCtx, type FxUnit } from './fx.ts';
import { Voice, zonesFor } from './voice.ts';
import type { AutoClip, Channel, Clip, Fx, Instrument, Multi, Note, Params, Pattern, PlayMode, Sample, Song } from './types.ts';

export const BLOCK = 128;
const MAX_VOICES = 96;
class Bus { l = new Float32Array(BLOCK); r = new Float32Array(BLOCK); fx = new Map<string, FxUnit>(); g = -1; pan = 0; peak = 0; quiet = 0; used = false; }

/** An automation clip's value at x steps from its start. */
export function curveAt(a: AutoClip, x: number): number {
  const p = a.pts; if (!p.length) return 0.5; if (x <= p[0]!.x) return p[0]!.y;
  for (let i = 1; i < p.length; i++) { const u = p[i - 1]!, v = p[i]!; if (x < v.x) { const f = (x - u.x) / (v.x - u.x || 1), e = u.c >= 0 ? Math.pow(f, 1 + u.c * 4) : 1 - Math.pow(1 - f, 1 - u.c * 4); return u.y + (v.y - u.y) * e; } }
  return p[p.length - 1]!.y;
}

export class Engine {
  sr: number; song: Song | null = null; playing = false; pos = 0; mode: PlayMode = { kind: 'range', from: 0, to: 64 }; loop = true; ended = false;
  masterFx = true; onlyTrack = ''; fades = new Map<string, number>(); // fades: the game preview's levels, outside the song. The first two are for stems: the master chain off, and one track alone
  next: { mode: PlayMode; at: number } | null = null; switched = false; metro = false; // next: what takes over at the coming bar line. metro: clicks on the beat, live only
  private click = 0; private clickF = 0;
  samples = new Map<string, Sample>(); multis = new Map<string, Multi>();
  voices: Voice[] = Array.from({ length: MAX_VOICES }, () => new Voice()); peaks = new Map<string, number>();
  private k = 0; private buses = new Map<string, Bus>(); private pats = new Map<string, Pattern>(); private chans = new Map<string, Channel>();
  private auto = new Map<string, number>(); private autoPre = new Set<string>(); private cache = new Map<string, Params>(); private seed = 1; private lastKey = new Map<string, number>();
  private pv: { s: Sample; pos: number; g: number } | null = null; private ctx: FxCtx;
  constructor(sr: number) { this.sr = sr; this.ctx = { sr, sps: 1, pos: 0 }; }

  get sps() { return this.sr * 15 / (this.song?.bpm ?? 120); }
  setSong(s: Song) {
    const old = this.sps; this.song = s; if (this.playing && old !== this.sps) this.k = Math.round(this.k * this.sps / old);
    this.pats = new Map(s.patterns.map(p => [p.id, p])); this.chans = new Map(s.channels.map(c => [c.id, c])); this.autoPre.clear();
    for (const a of s.autos) { const q = a.target.split('/'); this.autoPre.add(q.slice(0, -1).join('/')); }
    if (!s.autos.length) this.auto.clear();
    const heard = new Set<string>(); for (const c of [...s.channels, ...s.tracks, ...s.sends, s.master]) for (const f of c.fx) if (f.on && f.src) heard.add(f.src); for (const k of this.hits.keys()) if (!heard.has(k)) this.hits.delete(k); for (const k of heard) if (!this.hits.has(k)) this.hits.set(k, []); this.ctx.hits = this.hits;
    const live = new Set<string>(['master']); s.sends.forEach((_, i) => live.add('send/' + i)); for (const t of ['', ...s.tracks.map(t => t.id)]) { if (t) live.add('tr/' + t); for (const c of s.channels) live.add('ch/' + c.id + '|' + t); }
    for (const id of this.buses.keys()) if (!live.has(id)) this.buses.delete(id);
    for (const v of this.voices) if (v.alive && !this.chans.has(v.ch) && v.ch !== '~') v.alive = false;
  }
  /** lead: steps of clicks before it starts, to count in. */
  play(mode: PlayMode, at = -1, loop = true, lead = 0) { this.setMode(mode, at); if (lead) { this.k = -Math.round(lead * this.sps); this.pos = this.range()[0] - lead; } this.next = null; this.loop = loop; this.playing = true; this.ended = false; }
  /** Changes what plays; while playing, a new pattern or section starts where the old one was in its bar. */
  setMode(mode: PlayMode, at = -1) { this.mode = mode; const [a, b] = this.range(); this.k = Math.round((at >= a && at < b ? at - a : 0) * this.sps); this.pos = a + this.k / this.sps; }
  stop() { this.playing = false; this.next = null; for (const v of this.voices) if (v.alive) { v.gate = 0; if (v.wait) v.alive = false; else v.off(); } }
  seek(at: number) { this.setMode(this.mode, at); for (const v of this.voices) if (v.alive) v.off(); }
  range(): [number, number] { const m = this.mode; return m.kind === 'pattern' ? [0, this.pats.get(m.id)?.len ?? 16] : [m.from, Math.max(m.from + 1, m.to)]; }

  private tryFx: Fx[] = []; // the effects of a sound that is heard outside the song
  noteOn(ch: string, key: number, vel: number, id: number, inst?: Instrument, fx: Fx[] = []) { const c = inst ? null : this.chans.get(ch); const i = inst ?? c?.inst; if (inst) this.tryFx = fx; if (i) this.voice(inst ? '~' : ch, '', i, key, vel, -1, 0, id); }
  noteOff(id: number) { for (const v of this.voices) if (v.alive && v.live === id) { v.off(); v.live = 0; } }
  preview(s: Sample | null, g = 0.8) { this.pv = s && { s, pos: 0, g }; }
  /** Plays a game sound over the music, several at a time, and keeps the highest level of both together. */
  shoot(s: Sample, g: number) { this.shots = this.shots.slice(-15); this.shots.push({ s, pos: 0, g }); this.over = 0; }
  over = 0; shots: { s: Sample; pos: number; g: number }[] = [];

  private params(prefix: string, base: Params): Params {
    if (!this.autoPre.has(prefix)) return base;
    let c = this.cache.get(prefix); if (!c) this.cache.set(prefix, (c = {}));
    for (const k in base) c[k] = this.auto.get(prefix + '/' + k) ?? base[k]!;
    return c;
  }
  private moving = ''; private moves = (k: string) => this.auto.has(this.moving + '/' + k);
  /** The knobs a voice plays with: those of its instrument, automated or not, or between its soft and hard end. */
  private knobs(v: Voice, i: Instrument, prefix: string, vel: number): Params { const p = prefix ? this.params(prefix, i.p) : i.p; if (!i.soft) return p; const auto = !!prefix && this.autoPre.has(prefix); if (auto) this.moving = prefix; return v.blend(i.type, i.p, i.soft, vel, p, auto ? this.moves : null); }
  private val(prefix: string, k: string, base: number) { return this.autoPre.has(prefix) ? this.auto.get(prefix + '/' + k) ?? base : base; }
  private typeOf = (kind: string, id: string, fx?: string): string | undefined => {
    const s = this.song!; if (kind === 'ch' && !fx) return this.chans.get(id)?.inst.type;
    const l = kind === 'ch' ? this.chans.get(id)?.fx : kind === 'tr' ? s.tracks.find(t => t.id === id)?.fx : kind === 'send' ? s.sends[+id]?.fx : s.master.fx;
    return l?.find(f => f.id === fx)?.type;
  };
  private automate() {
    const s = this.song!; if (!s.autos.length) return;
    if (this.mode.kind === 'pattern') { this.auto.clear(); return; }
    const best = new Map<string, AutoClip>();
    for (const a of s.autos) if (a.t <= this.pos + 1e-6) { const b = best.get(a.target); if (!b || a.t > b.t) best.set(a.target, a); }
    for (const a of s.autos) if (!best.has(a.target)) this.auto.delete(a.target);
    for (const [t, a] of best) { const d = defOf(t, this.typeOf); if (d) this.auto.set(t, fromUnit(d, curveAt(a, Math.min(a.l, this.pos - a.t)))); }
  }

  private voice(ch: string, tr: string, inst: Instrument, key: number, vel: number, gate: number, wait: number, live = 0, amp = 1) {
    const at = ch === '~' ? '' : 'ch/' + ch + '/p', bus = 'ch/' + ch + '|' + tr, prev = this.lastKey.get(bus);
    this.lastKey.set(bus, key);
    const group = ch === '~' ? 0 : this.chans.get(ch)?.cut; if (group && this.cuts(inst, key)) for (const v of this.voices) if (v.alive && (group < 0 ? v.ch === ch : this.chans.get(v.ch)?.cut === group) && this.cuts(this.chans.get(v.ch)!.inst, v.key)) v.cutOff(wait);
    const go = (src?: Parameters<Voice['start']>[11]) => {
      let v = this.voices.find(x => !x.alive);
      if (!v) v = this.voices.reduce((a, b) => (b.age > a.age ? b : a));
      const p = this.knobs(v, inst, at, vel); v.start(this.sr, bus, ch, inst.type, p, key, vel, gate, wait, this.seed++ * 7919, inst.type === 'sub' && p.glide! > 0.002 && prev !== undefined ? prev : key, src); v.live = live; v.amp = amp * (inst.gain ?? 1);
    };
    if (inst.type === 'sample') { const smp = this.samples.get(inst.sample ?? ''); const c = inst.cuts, i = key - 60; if (smp) { if (!c?.length) go({ smp }); else if (i >= 0 && i < c.length) go({ smp, cut: [c[i]!, c[i + 1] ?? 1] }); } }
    else if (inst.type === 'multi') { const m = this.multis.get(inst.sample ?? ''); if (m) for (const z of zonesFor(m, key, vel)) go({ smp: m.samples[z.s], z }); }
    else go();
    if (inst.more?.length) this.layers(inst, bus, ch, key, vel, gate, wait, live, amp, prev);
  }
  private mates = 0;
  /** The extra synths of an instrument, started with its first sound. */
  private layers(inst: Instrument, bus: string, ch: string, key: number, vel: number, gate: number, wait: number, live: number, amp: number, prev: number | undefined) {
    const mate = ++this.mates; for (const v of this.voices) if (v.alive && v.age === 0 && v.bus === bus && v.key === key && v.wait === wait && !v.mate) v.mate = mate;
    inst.more!.forEach((m, j) => {
      if (m.off) return; let v = this.voices.find(x => !x.alive); if (!v) v = this.voices.reduce((a, b) => (b.age > a.age ? b : a)); const i = m.inst, k = key + m.tune, p = this.knobs(v, i, '', vel), from = i.type === 'sub' && p.glide! > 0.002 && prev !== undefined ? prev + m.tune : k;
      v.start(this.sr, bus, ch, i.type, p, k, vel, gate, wait, this.seed++ * 7919, from); v.live = live; v.amp = amp * (inst.gain ?? 1) * (i.gain ?? 1) * m.vol; v.li = j; v.pan = m.pan; v.mate = mate; v.up = m.tune;
    });
  }
  private hit(c: Channel, tr: string, n: Note, gate: number, wait: number, clip?: Clip) {
    const up = clip?.k && !this.fixed(c.inst) ? clip.k : 0;
    if (n.s) { const bus = 'ch/' + c.id + '|' + tr; let v: Voice | undefined; for (const x of this.voices) if (x.alive && x.bus === bus && (!v || x.age < v.age)) v = x; if (v) { if (v.mate) for (const x of this.voices) if (x.alive && x !== v && x.mate === v.mate) { x.slide(n.k + up + x.up, gate); x.gate = Math.max(x.gate, gate + wait); } v.slide(n.k + up + v.up, gate); v.gate = Math.max(v.gate, gate + wait); this.lastKey.set(bus, n.k + up); return; } }
    this.voice(c.id, tr, c.inst, n.k + up, n.v, gate, wait, 0, clip?.v ?? 1);
  }
  /** Of a recorded drum kit only the hi-hats cut each other, not the kick. */
  private cuts(i: Instrument, key: number) { return i.type !== 'multi' || !this.fixed(i) || key === 42 || key === 44 || key === 46; }
  /** Whether its keys are different sounds, so that transposing makes no sense: drums, kits, slices. */
  private fixed(i: Instrument): boolean { if (i.type === 'drum' || i.cuts?.length) return true; const m = i.type === 'multi' ? this.multis.get(i.sample ?? '') : undefined; if (!m) return false; let f = this.kits.get(m); if (f === undefined) this.kits.set(m, (f = m.zones.filter(z => z.kl === z.kh).length > m.zones.length / 2)); return f; }
  private kits = new WeakMap<Multi, boolean>();
  private hits = new Map<string, number[]>();
  private tick(m: number, off: number, from: number) { const sps = this.sps, b = Math.ceil((from + this.k / sps) / 4 - 1e-6) * 4, w = Math.round((b - from) * sps) - this.k; if (w >= 0 && w < m) { this.click = -(off + w); this.clickF = b % 16 ? 1100 : 1650; this.clicking = true; } }
  private clicking = false;
  /** Starts the notes that begin in the next m samples. */
  private seq(m: number, off: number) {
    const s = this.song!, sps = this.sps, [from] = this.range(), a = from + this.k / sps, b = from + (this.k + m) / sps, soloC = s.channels.some(c => c.solo), swing = s.swing * 0.5;
    const at = (t: number) => (swing && (Math.floor(t + 1e-6) & 1) ? t + swing * (1 - (t - Math.floor(t + 1e-6))) : t);
    const run = (p: Pattern, tr: string, t0: number, o: number, end: number, clip?: Clip, still = false) => { // still: not heard, only what listens to it
      for (const c of s.channels) {
        const notes = p.notes[c.id], quiet = still || c.mute || (soloC && !c.solo), l = this.hits.get(c.id); if (!notes || (quiet && !l)) continue;
        for (const n of notes) {
          if (n.t >= p.len) continue;
          for (let t = t0 - o + n.t + Math.max(0, Math.floor((a - 1 - t0 + o - n.t) / p.len)) * p.len; t < b; t += p.len) {
            if (t < t0 - 1e-6 || t >= end - 1e-6) continue;
            const w = Math.round((at(t) - from) * sps) - this.k;
            if (w >= 0 && w < m) { l?.push(off + w); if (!quiet) this.hit(c, tr, n, Math.max(1, Math.round(Math.min(n.d, end - t) * sps) - 1), off + w, clip); }
          }
        }
      }
    };
    if (this.mode.kind === 'pattern') { const p = this.pats.get(this.mode.id); if (p && !this.mode.quiet) { run(p, '', 0, 0, p.len); if (this.mode.with) for (const id of this.mode.with) { const g = this.pats.get(id); if (g && g !== p) run(g, '', 0, 0, p.len); } } return; }
    const soloT = s.tracks.some(t => t.solo);
    for (const t of s.tracks) {
      const still = this.onlyTrack ? t.id !== this.onlyTrack : t.mute || (soloT && !t.solo); if (still && !this.hits.size) continue;
      for (const c of t.clips) if (!c.mute && c.t < b && c.t + c.l > a - 1) { const p = this.pats.get(c.p); if (p) run(p, t.id, c.t, c.o, c.t + c.l, c, still); }
    }
  }
  private bus(id: string): Bus { let b = this.buses.get(id); if (!b) this.buses.set(id, (b = new Bus())); return b; }
  private chain(b: Bus, prefix: string, fx: Fx[], n: number) {
    for (const f of fx) { if (!f.on) continue; const key = f.id + f.type + (f.p.kind ?? ''); this.ctx.src = f.src ?? ''; let u = b.fx.get(key); if (!u) b.fx.set(key, (u = makeFx(f.type, this.sr, f.p.kind))); u.run(b.l, b.r, n, this.params(prefix + '/fx/' + f.id, f.p), this.ctx); }
    if (b.fx.size > fx.length + 4) for (const k of b.fx.keys()) if (!fx.some(f => f.id + f.type + (f.p.kind ?? '') === k)) b.fx.delete(k);
  }
  /** Adds one bus into another with volume and pan, gliding so knob moves don't click. */
  private into(b: Bus, out: Bus, vol: number, pan: number, n: number, send = 1) {
    if (b.g < 0) { b.g = vol; b.pan = pan; }
    const dg = (vol - b.g) / n, dp = (pan - b.pan) / n; let g = b.g, p = b.pan, pk = 0;
    for (let i = 0; i < n; i++) { g += dg; p += dp; const l = b.l[i]! * g * Math.min(1, 1 - p), r = b.r[i]! * g * Math.min(1, 1 + p); out.l[i]! += l * send; out.r[i]! += r * send; const x = Math.abs(l) > Math.abs(r) ? Math.abs(l) : Math.abs(r); if (x > pk) pk = x; }
    b.peak = Math.max(b.peak, pk);
  }
  private settle(b: Bus, vol: number, pan: number) { b.g = vol; b.pan = pan; }

  /** Fills L and R (at most BLOCK samples). */
  process(L: Float32Array, R: Float32Array, n = L.length) {
    const s = this.song; L.fill(0, 0, n); R.fill(0, 0, n);
    if (s) {
      this.ctx.sps = this.sps; this.ctx.pos = this.pos; for (const l of this.hits.values()) if (l.length) l.length = 0;
      if (this.playing) {
        this.automate(); let i = 0;
        while (i < n && this.playing) {
          const [a, b] = this.range(), total = Math.round((b - a) * this.sps); let stop = total;
          if (this.next) { stop = Math.min(total, Math.round((Math.ceil((a + this.k / this.sps) / 16 - 1e-4) * 16 - a) * this.sps)); if (this.k >= stop) { const t = this.next; this.next = null; this.setMode(t.mode, t.at); this.switched = true; continue; } }
          if (this.k >= total) { if (this.loop) this.k = 0; else { this.playing = false; this.ended = true; break; } }
          const m = Math.min(n - i, stop - this.k); if (this.metro || this.k < 0) this.tick(m, i, a); if (this.k + m > 0) this.seq(m, i); this.k += m; i += m; this.pos = a + this.k / this.sps;
        }
      } else if (this.auto.size) this.auto.clear();
      for (const b of this.buses.values()) { b.l.fill(0); b.r.fill(0); b.used = false; }
      for (const v of this.voices) if (v.alive) {
        const b = this.bus(v.bus); b.used = true;
        if (v.ch !== '~') { const c = this.chans.get(v.ch), i = v.li < 0 ? c?.inst : c?.inst.more?.[v.li]?.inst; if (!i || i.type !== v.type) { v.alive = false; continue; } v.p = this.knobs(v, i, v.li < 0 ? 'ch/' + v.ch + '/p' : '', v.vel); }
        v.render(b.l, b.r, n);
      }
      const M = this.bus('master'), solo = s.tracks.some(t => t.solo), run = (b: Bus, fx: Fx[]) => { if (b.used) b.quiet = 0; else b.quiet += n; return b.used || (fx.some(f => f.on) && b.quiet < this.sr * 14); };
      const chans = (tr: string, out: Bus) => { let any = false; for (const c of s.channels) { const b = this.buses.get('ch/' + c.id + '|' + tr), q = 'ch/' + c.id; if (!b || !run(b, c.fx)) continue; any = true; this.chain(b, q, c.fx, n); this.into(b, out, c.mute ? 0 : this.val(q, 'vol', c.vol), this.val(q, 'pan', c.pan), n); this.settle(b, c.mute ? 0 : this.val(q, 'vol', c.vol), this.val(q, 'pan', c.pan)); } return any; };
      const sends = s.sends.map((_, i) => this.bus('send/' + i));
      for (const t of s.tracks) {
        const b = this.bus('tr/' + t.id), q = 'tr/' + t.id; if (chans(t.id, b)) b.used = true; if (!run(b, t.fx)) continue;
        this.chain(b, q, t.fx, n); const vol = (this.onlyTrack ? t.id !== this.onlyTrack : t.mute || (solo && !t.solo)) ? 0 : this.val(q, 'vol', t.vol) * (this.fades.get(t.id) ?? 1), pan = this.val(q, 'pan', t.pan);
        t.sends.forEach((x, i) => { if (x > 0 && sends[i]) { this.into(b, sends[i]!, vol, pan, n, x); sends[i]!.used = true; } }); this.into(b, M, vol, pan, n); this.settle(b, vol, pan);
      }
      s.sends.forEach((x, i) => { const b = sends[i]!; if (!run(b, x.fx)) return; this.chain(b, 'send/' + i, x.fx, n); this.into(b, M, this.val('send/' + i, 'vol', x.vol), 0, n); this.settle(b, this.val('send/' + i, 'vol', x.vol), 0); });
      chans('', M); const raw = this.buses.get('ch/~|'); if (raw && run(raw, this.tryFx)) { this.chain(raw, 'try', this.tryFx, n); this.into(raw, M, 0.8, 0, n); }
      if (this.masterFx) this.chain(M, 'master', s.master.fx, n);
      const out = this.bus('out'), v = this.val('master', 'vol', s.master.vol); this.into(M, out, v, 0, n); this.settle(M, v, 0);
      for (let i = 0; i < n; i++) { L[i] = out.l[i]!; R[i] = out.r[i]!; }
    }
    if (this.clicking) for (let i = 0; i < n; i++) { const t = this.click++; if (t < 0) continue; const x = Math.sin(t * this.clickF * 6.2832 / this.sr) * Math.exp(-t / this.sr * 90) * 0.35; L[i]! += x; R[i]! += x; if (t > this.sr * 0.08) { this.clicking = false; break; } }
    if (this.pv && !this.once(this.pv, L, R, n)) this.pv = null;
    if (this.shots.length) { let gone = false; for (const q of this.shots) if (!this.once(q, L, R, n)) { q.pos = -1; gone = true; } for (let i = 0; i < n; i++) this.over = Math.max(this.over, Math.abs(L[i]!), Math.abs(R[i]!)); if (gone) this.shots = this.shots.filter(q => q.pos >= 0); }
  }
  private once(q: { s: Sample; pos: number; g: number }, L: Float32Array, R: Float32Array, n: number): boolean { const st = q.s.sr / this.sr, r = q.s.r ?? q.s.l, N = q.s.l.length; for (let i = 0; i < n; i++) { const j = q.pos | 0; if (j >= N - 1) return false; const f = q.pos - j; L[i]! += (q.s.l[j]! * (1 - f) + q.s.l[j + 1]! * f) * q.g; R[i]! += (r[j]! * (1 - f) + r[j + 1]! * f) * q.g; q.pos += st; } return true;
  }
  /** Highest levels since the last call, by bus: tr/<id>, ch/<id>, master. */
  meters(): Record<string, number> {
    const o: Record<string, number> = {};
    for (const [id, b] of this.buses) { if (!b.peak) continue; const k = id.split('|')[0]!; o[k] = Math.max(o[k] ?? 0, b.peak); b.peak = 0; }
    return o;
  }
}
