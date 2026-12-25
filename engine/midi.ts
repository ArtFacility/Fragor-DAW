export interface MidiTrack { name: string; ch: number; prog: number; notes: { t: number; d: number; k: number; v: number }[]; vol: number; pan: number }
export interface MidiSong { bpm: number; tempos: number; // how many different tempos the file has: bpm is the one most of it is in
  tracks: MidiTrack[] }
/** Reads a .mid file into one track per track and MIDI channel, with times in sixteenth steps. */
export function parseMidi(buf: ArrayBuffer): MidiSong { try { return read(buf); } catch (e) { if (e instanceof RangeError) throw new Error('This MIDI file is damaged or cut short'); throw e; } }
function read(buf: ArrayBuffer): MidiSong {
  const v = new DataView(buf), id = (o: number) => String.fromCharCode(...new Uint8Array(buf, o, 4)); if (buf.byteLength < 14 || id(0) !== 'MThd') throw new Error('Not a MIDI file');
  const div = v.getUint16(12); if (div & 0x8000) throw new Error('This MIDI file is timed in film frames, which Fragor does not read');
  const st = 4 / div, out: MidiTrack[] = [], tempo: { t: number; b: number }[] = []; let last = 0, o = 8 + v.getUint32(4);
  while (o + 8 <= buf.byteLength) {
    const n = v.getUint32(o + 4), end = Math.min(buf.byteLength, o + 8 + n), trk = id(o) === 'MTrk'; let p = o + 8, t = 0, run = 0, name = ''; o = end; if (!trk) continue;
    const by = new Map<number, MidiTrack>(), open = new Map<number, { t: number; v: number }[]>(), prog: number[] = [], vol: number[] = [], pan: number[] = [], len = () => { let x = 0, b: number; do { b = v.getUint8(p++); x = (x << 7) | (b & 127); } while (b & 128 && p < end); return x; };
    while (p < end) {
      t += len(); if (p >= end) break; let s = v.getUint8(p); if (s & 128) p++; else s = run;
      if (s === 0xff) { const k = v.getUint8(p++), l = len(); if (k === 3) name = new TextDecoder().decode(new Uint8Array(buf, p, l)); if (k === 0x51) tempo.push({ t, b: Math.round(6e8 / Math.max(1, (v.getUint8(p) << 16) | v.getUint16(p + 1))) / 10 }); p += l; continue; }
      if (s === 0xf0 || s === 0xf7) { p += len(); continue; } if (s < 128) throw new Error('This MIDI file is damaged or cut short'); run = s;
      const c = s & 15, e = s >> 4, a = v.getUint8(p++), b = e === 12 || e === 13 ? 0 : v.getUint8(p++), key = c * 128 + a;
      if (e === 12) prog[c] = a; if (e === 11 && a === 7) vol[c] ??= b / 127; if (e === 11 && a === 10) pan[c] ??= Math.max(-1, (b - 64) / 63);
      if (e === 9 && b) { const l = open.get(key) ?? []; l.push({ t, v: b }); open.set(key, l); }
      else if (e === 8 || e === 9) { const q = open.get(key)?.shift(); if (q) { let m = by.get(c); if (!m) by.set(c, (m = { name: '', ch: c, prog: prog[c] ?? 0, notes: [], vol: 1, pan: 0 })); m.notes.push({ t: q.t * st, d: Math.max(0.1, (t - q.t) * st), k: a, v: q.v / 127 }); } }
    }
    last = Math.max(last, t); for (const m of by.values()) { m.name = name; m.vol = vol[m.ch] ?? 100 / 127; m.pan = pan[m.ch] ?? 0; m.notes.sort((x, y) => x.t - y.t); out.push(m); }
  }
  if (!out.length) throw new Error('No notes in this MIDI file'); tempo.sort((x, y) => x.t - y.t); const held = new Map<number, number>(); if (tempo[0]?.t !== 0) tempo.unshift({ t: 0, b: 120 }); tempo.forEach((x, i) => held.set(x.b, (held.get(x.b) ?? 0) + (tempo[i + 1]?.t ?? Math.max(last, x.t + 1)) - x.t));
  const long = [...held].filter(x => x[1] > 0).sort((x, y) => y[1] - x[1]); return { bpm: long[0]![0], tempos: long.length, tracks: out };
}
