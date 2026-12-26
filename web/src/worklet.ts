/// <reference types="vite/client" />
// The audio thread: the engine, fed by messages.
import { Engine } from '../../engine/engine.ts';
import { Meter } from '../../engine/loud.ts';
import type { Song } from '../../engine/types.ts';
import type { ToEngine } from './audio.ts';

declare const sampleRate: number; declare const currentTime: number;
declare class AudioWorkletProcessor { port: MessagePort; }
declare function registerProcessor(n: string, c: unknown): void;

registerProcessor('fragor', class extends AudioWorkletProcessor {
  e = new Engine(sampleRate); n = 0; busy = 0; gen = 0; wait: { m: ToEngine & { t: 'play' }; when: number } | null = null; // wait: a start at an agreed moment
  loud = new Meter(sampleRate);
  constructor() {
    super();
    this.port.onmessage = ({ data: m }: MessageEvent<ToEngine>) => {
      const e = this.e; if (m.t === 'play' && m.when !== undefined) { this.wait = { m, when: m.when }; return; } if ('gen' in m) { this.gen = m.gen; this.wait = null; }
      switch (m.t) {
        case 'song': e.setSong(m.song); break;
        case 'patch': { // only what changed; lists keep their unchanged entries
          const s = { ...e.song! } as Record<string, unknown>;
          for (const [k, v] of Object.entries(m.set)) s[k] = v;
          for (const [k, v] of Object.entries(m.lists)) { const old = new Map((s[k] as { id: string }[]).map(x => [x.id, x])); for (const x of v.changed) old.set(x.id, x); s[k] = v.ids.map(i => old.get(i)!); }
          e.setSong(s as unknown as Song); break;
        }
        case 'sample': e.samples.set(m.id, m.s); break;
        case 'multi': e.multis.set(m.id, m.m); break;
        case 'play': this.loud.clear(); e.play(m.mode, m.at, true, m.lead); break;
        case 'mode': e.next = null; e.setMode(m.mode, m.keep ? e.pos : m.at); break;
        case 'next': e.next = { mode: m.mode, at: m.at }; break;
        case 'metro': e.metro = m.on; break;
        case 'stop': e.stop(); break;
        case 'on': e.noteOn(m.ch, m.key, m.vel, m.id, m.inst, m.fx); break;
        case 'off': e.noteOff(m.id); break;
        case 'fades': e.fades = new Map(Object.entries(m.f)); break;
        case 'hear': e.preview(m.s, m.g); break;
        case 'shot': { const s = e.samples.get(m.id); if (s) e.shoot(s, m.g); break; }
      }
    };
  }
  process(_: unknown, outs: Float32Array[][]) {
    const [L, R] = outs[0]!; if (!L || !R) return true; const e = this.e; if (this.wait && currentTime + L.length / sampleRate / 2 >= this.wait.when) { const { m } = this.wait; this.wait = null; this.gen = m.gen; this.loud.clear(); e.play(m.mode, m.at, true, m.lead ?? 0); }
    const t0 = Date.now(); e.process(L, R, L.length); if (e.playing) this.loud.add(L, R); this.busy += Date.now() - t0; // whole milliseconds, but right on average
    if (this.n % 1200 === 1199) { this.port.postMessage({ t: 'load', v: this.busy / (1200 * L.length / sampleRate * 1000) }); this.busy = 0; }
    if (e.switched) { e.switched = false; this.port.postMessage({ t: 'switched', gen: this.gen, pos: e.pos }); }
    if (++this.n % 12 === 0) { let v = 0; for (const x of e.voices) if (x.alive) v++; this.port.postMessage({ t: 'tick', gen: this.gen, pos: e.pos, time: currentTime + L.length / sampleRate, playing: e.playing, meters: e.meters(), voices: v, loud: this.loud.now, over: e.over }); }
    return true;
  }
});

// The microphone, handed over in pieces with the moment each began. It makes no sound.
registerProcessor('fragor-ear', class extends AudioWorkletProcessor {
  b = new Float32Array(1024); n = 0; at = 0;
  process(ins: Float32Array[][]) { const x = ins[0]?.[0]; if (!this.n) this.at = currentTime; if (x) this.b.set(x, this.n); else this.b.fill(0, this.n, this.n + 128); this.n += x?.length ?? 128; if (this.n >= this.b.length) { this.port.postMessage({ s: this.b, at: this.at }, [this.b.buffer]); this.b = new Float32Array(1024); this.n = 0; } return true; }
});
