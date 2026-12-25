// Unpacks a SoundFont (.sf2) into single instruments, so that a song loads only what it plays.
import { hz } from './dsp.ts';
import type { Multi, Sample, Zone } from './types.ts';

export interface PresetInfo { name: string; bank: number; prog: number }
interface Gen { [op: number]: number }
const lo = (v: number) => v & 255, hi = (v: number) => (v >> 8) & 255, s16 = (v: number) => (v << 16) >> 16, sec = (tc: number | undefined) => (tc === undefined || tc <= -12000 ? 0.001 : Math.pow(2, tc / 1200));

export class SoundFont {
  presets: PresetInfo[] = []; private d: DataView; private c = new Map<string, [number, number]>(); private smpl: [number, number] = [0, 0];
  constructor(buf: ArrayBuffer) {
    this.d = new DataView(buf); if (this.str(0, 4) !== 'RIFF' || this.str(8, 4) !== 'sfbk') throw new Error('Not a SoundFont (.sf2) file');
    const walk = (a: number, b: number) => { while (a + 8 <= b) { const id = this.str(a, 4), n = this.d.getUint32(a + 4, true), at = a + 8; if (at + n > buf.byteLength) throw new Error('The SoundFont file is cut short'); if (id === 'LIST') walk(at + 4, at + n); else if (id === 'smpl') this.smpl = [at, n]; else this.c.set(id, [at, n]); a = at + n + (n & 1); } };
    walk(12, buf.byteLength); for (const k of ['phdr', 'pbag', 'pgen', 'inst', 'ibag', 'igen', 'shdr']) if (!this.c.has(k)) throw new Error('The SoundFont has no ' + k + ' table');
    const [p, n] = this.c.get('phdr')!; for (let i = 0; i < n / 38 - 1; i++) this.presets.push({ name: this.str(p + i * 38, 20), prog: this.d.getUint16(p + i * 38 + 20, true), bank: this.d.getUint16(p + i * 38 + 22, true) });
  }
  private str(o: number, n: number) { let s = ''; for (let i = 0; i < n; i++) { const c = this.d.getUint8(o + i); if (!c) break; s += String.fromCharCode(c); } return s.trim(); }
  /** The generator lists of a preset's or instrument's zones; the global zone's values are filled in. */
  private zones(hdr: string, size: number, off: number, bag: string, gen: string, i: number, last: number): Gen[] {
    const [h] = this.c.get(hdr)!, [b] = this.c.get(bag)!, [g] = this.c.get(gen)!, a = this.d.getUint16(h + i * size + off, true), z = this.d.getUint16(h + (i + 1) * size + off, true), out: Gen[] = []; let glob: Gen = {};
    for (let q = a; q < z; q++) { const x: Gen = {}; for (let j = this.d.getUint16(b + q * 4, true); j < this.d.getUint16(b + q * 4 + 4, true); j++) x[this.d.getUint16(g + j * 4, true)] = this.d.getUint16(g + j * 4 + 2, true); if (x[last] === undefined) { if (q === a) glob = x; } else out.push({ ...glob, ...x }); }
    return out;
  }
  unpack(index: number): Multi {
    const samples: Sample[] = [], seen = new Map<number, number>(), zones: Zone[] = [], [sh] = this.c.get('shdr')!, d = this.d;
    for (const P of this.zones('phdr', 38, 24, 'pbag', 'pgen', index, 41)) for (const I of this.zones('inst', 22, 20, 'ibag', 'igen', P[41]!, 53)) {
      const add = (op: number, def: number) => s16(I[op] ?? def) + s16(P[op] ?? 0), kl = Math.max(lo(I[43] ?? 0x7f00), lo(P[43] ?? 0x7f00)), kh = Math.min(hi(I[43] ?? 0x7f00), hi(P[43] ?? 0x7f00)), vl = Math.max(lo(I[44] ?? 0x7f00), lo(P[44] ?? 0x7f00)), vh = Math.min(hi(I[44] ?? 0x7f00), hi(P[44] ?? 0x7f00)); if (kl > kh || vl > vh) continue;
      const o = sh + I[53]! * 46, S = d.getUint32(o + 20, true), E = d.getUint32(o + 24, true), LS = d.getUint32(o + 28, true), LE = d.getUint32(o + 32, true), sr = d.getUint32(o + 36, true) || 44100; if (E <= S || d.getUint16(o + 44, true) & 0x8000) continue;
      let s = seen.get(I[53]!); if (s === undefined) { const l = new Float32Array(E - S); for (let i = 0; i < l.length; i++) l[i] = d.getInt16(this.smpl[0] + (S + i) * 2, true) / 32768; s = samples.push({ sr, l }) - 1; seen.set(I[53]!, s); }
      const n = E - S, at = (a: number, b: number) => s16(I[a] ?? 0) + s16(I[b] ?? 0) * 32768, root = I[58] !== undefined && I[58] < 128 ? I[58] : d.getUint8(o + 40), cb = Math.max(0, add(37, 1000)), att = Math.max(0, add(48, 0)) * 0.4, fc = add(8, 13500);
      const mp = add(7, 0) / 100, mf = add(11, 0) / 100, vb = add(6, 0) / 100, extra: Partial<Zone> = {}; if (mp || mf) extra.m = { d: sec(add(25, -12000)), a: sec(add(26, -12000)), h: sec(add(27, -12000)), dc: sec(add(28, -12000)), s: 1 - Math.min(1000, Math.max(0, add(29, 0))) / 1000, pitch: mp, cut: mf };
      if (vb) extra.v = { depth: vb, hz: 8.176 * Math.pow(2, add(24, 0) / 1200), d: sec(add(23, -12000)) };
      zones.push({ ...extra, kl, kh, vl, vh, root, tune: add(51, 0) + (add(52, 0) + d.getInt8(o + 41)) / 100, scale: add(56, 100) / 100, gain: Math.pow(10, -att / 200), pan: Math.max(-1, Math.min(1, add(17, 0) / 500)), s,
        ls: Math.max(0, Math.min(n, LS - S + at(2, 45))), le: Math.max(0, Math.min(n, LE - S + at(3, 50))), loop: ([0, 1, 0, 3] as const)[(I[54] ?? 0) & 3]!, a: sec(add(34, -12000)), h: sec(add(35, -12000)), d: sec(add(36, -12000)), su: I[37] === undefined && P[37] === undefined ? 1 : Math.pow(10, -Math.min(1000, cb) / 200), r: Math.min(8, sec(add(38, -12000))), cut: fc >= 13400 ? 20000 : hz(fc / 100), res: Math.min(0.8, Math.max(0, add(9, 0)) / 500) });
    }
    return { name: this.presets[index]?.name ?? '', samples, zones };
  }
}
/** One unpacked instrument as a file: a JSON header, then 16-bit samples. */
export function packMulti(m: Multi, plugin?: string): Uint8Array { // plugin: the sound in the words of the plugin it was recorded from, to change it there later
 
  const head = new TextEncoder().encode(JSON.stringify({ name: m.name, ...(plugin ? { plugin } : {}), zones: m.zones, samples: m.samples.map(s => ({ sr: s.sr, n: s.l.length })) })), pad = (4 - (head.length + 8) % 4) % 4, tot = m.samples.reduce((a, s) => a + s.l.length, 0), b = new Uint8Array(8 + head.length + pad + tot * 2), v = new DataView(b.buffer);
  v.setUint32(0, 0x46524d31); v.setUint32(4, head.length + pad, true); b.set(head, 8); b.fill(32, 8 + head.length, 8 + head.length + pad); let o = 8 + head.length + pad; for (const s of m.samples) for (const x of s.l) { v.setInt16(o, Math.max(-32768, Math.min(32767, Math.round(x * 32768))), true); o += 2; } return b;
}
export function unpackMulti(buf: ArrayBuffer): Multi {
  const v = new DataView(buf); if (v.getUint32(0) !== 0x46524d31) throw new Error('Not a Fragor instrument'); const n = v.getUint32(4, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n))) as { name: string; zones: Zone[]; samples: { sr: number; n: number }[] }; let o = 8 + n;
  return { name: h.name, zones: h.zones, samples: h.samples.map(s => { const l = new Float32Array(s.n); for (let i = 0; i < s.n; i++, o += 2) l[i] = v.getInt16(o, true) / 32768; return { sr: s.sr, l }; }) };
}
