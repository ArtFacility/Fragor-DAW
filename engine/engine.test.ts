import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FX, INST, defaults, fromUnit, toUnit } from './defs.ts';
import { Engine } from './engine.ts';
import { parseMidi } from './midi.ts';
import { render, songEnd, wav, type Bank } from './render.ts';
import { KINDS, finish, roll, vary } from './sfx.ts';
import { packMulti, SoundFont, unpackMulti } from './sf2.ts';
import { channel, fx, inst, newSong, pattern } from './song.ts';
import type { FxType, InstType, Multi, Sample, Song } from './types.ts';

const bank = (): Bank => ({ samples: new Map(), multis: new Map() });
const tone = (f: number, s = 1, sr = 44100): Sample => ({ sr, l: Float32Array.from({ length: sr * s }, (_, i) => Math.sin(2 * Math.PI * f * i / sr) * 0.5) });
const peak = (a: Float32Array) => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
const rms = (a: Float32Array, i = 0, j = a.length) => Math.sqrt(a.subarray(i, j).reduce((s, x) => s + x * x, 0) / (j - i));
const sane = (s: Sample, name: string) => { for (const a of [s.l, s.r ?? s.l]) assert.ok(a.every(Number.isFinite), name + ' has invalid numbers'); assert.ok(peak(s.l) > 0.001, name + ' is silent'); assert.ok(peak(s.l) <= 1, name + ' clips: ' + peak(s.l)); };
/** The strongest frequency, by checking candidates around the expected one. */
const strength = (a: Float32Array, f: number, sr = 44100) => { let c = 0, s = 0; for (let i = 0; i < a.length; i++) { const w = 2 * Math.PI * f * i / sr; c += a[i]! * Math.cos(w); s += a[i]! * Math.sin(w); } return Math.hypot(c, s) / a.length; };
function one(type: InstType, p = {}): Song {
  const s = newSong('t'); s.channels = [channel('A', inst(type, p), '#fff', 0.8, 'a')]; s.patterns = [pattern('P', '#fff', 16, { a: [{ t: 0, d: 4, k: 69, v: 0.9 }, { t: 8, d: 2, k: 72, v: 0.6 }] }, 'p')]; s.tracks[0]!.clips = [{ id: 'c', p: 'p', t: 0, l: 32, o: 0 }]; return s;
}
const multi = (): Multi => ({ name: 'M', samples: [tone(440)], zones: [{ kl: 0, kh: 127, vl: 0, vh: 127, root: 69, tune: 0, scale: 1, gain: 1, pan: 0, s: 0, ls: 1000, le: 41000, loop: 1, a: 0.001, h: 0, d: 0.1, su: 1, r: 0.1, cut: 20000, res: 0 }] });

test('every instrument makes sound without clipping', () => {
  for (const t of Object.keys(INST) as InstType[]) { const b = bank(), s = one(t); if (t === 'sample') { b.samples.set('x', tone(261.6)); s.channels[0]!.inst.sample = 'x'; } if (t === 'multi') { b.multis.set('x', multi()); s.channels[0]!.inst.sample = 'x'; } sane(render(s, b, { mode: { kind: 'range', from: 0, to: 32 }, tail: 1 }), t); }
  for (let k = 0; k < 5; k++) sane(render(one('drum', { kind: k }), bank(), { mode: { kind: 'range', from: 0, to: 16 }, tail: 1 }), 'drum ' + k);
});
test('instruments play in tune', () => {
  const b = bank(); b.samples.set('x', tone(261.63)); b.multis.set('x', multi());
  for (const [t, p] of [['chip', { wave: 0, vib: 0 }], ['chip', { wave: 1 }], ['sub', { det: 0, mix: 0 }], ['fm', { fine: 0, s: 1 }], ['sample', {}], ['multi', {}]] as [InstType, object][]) {
    const s = one(t, p); if (t === 'sample' || t === 'multi') s.channels[0]!.inst.sample = 'x'; const a = render(s, b, { mode: { kind: 'range', from: 0, to: 16 } }).l.subarray(2000, 18000), on = strength(a, 440);
    assert.ok(on > strength(a, 466) * 4 && on > strength(a, 415) * 4, t + ' is out of tune');
  }
});
test('every effect stays sane at the ends of every knob', () => {
  for (const t of Object.keys(FX) as FxType[]) for (const d of [null, ...FX[t].defs]) for (const u of d ? [0, 1] : [0.5]) {
    const s = one('sub'); s.master.fx = [fx(t, d ? { [d.k]: fromUnit(d, u) } : {}), fx('limit')]; const r = render(s, bank(), { mode: { kind: 'range', from: 0, to: 12 }, tail: 0.3 }); assert.ok(r.l.every(Number.isFinite) && r.r!.every(Number.isFinite), `${t} ${d?.k} ${u}`); assert.ok(peak(r.l) <= 1, `${t} ${d?.k} ${u} clips`);
  }
});
test('notes start on the exact sample', () => {
  const s = one('drum', { kind: 2 }); s.bpm = 120; s.patterns[0]!.notes.a = [{ t: 4, d: 1, k: 60, v: 1 }]; s.master.fx = []; const r = render(s, bank(), { mode: { kind: 'range', from: 0, to: 16 } }), at = r.l.findIndex(x => Math.abs(x) > 1e-5), want = 4 * 44100 / 8;
  assert.ok(at >= want && at < want + 40, `${at} vs ${want}`);
});
test('a render is repeatable, and live playing equals an export', () => {
  const s = one('sub', { noise: 0.4 }); s.tracks[0]!.fx = [fx('reverb')]; const o = { mode: { kind: 'range', from: 0, to: 32 } as const, track: undefined, tail: 0 }, a = render(s, bank(), o), b = render(s, bank(), o); assert.deepEqual(a.l, b.l);
  const e = new Engine(44100); e.setSong(s); e.play(o.mode, -1, false); const L = new Float32Array(128), R = new Float32Array(128); for (let i = 0; i < 50; i++) { e.process(L, R); assert.deepEqual([...L], [...a.l.subarray(i * 128, i * 128 + 128)]); if (i === 20) e.setSong(structuredClone(s)); }
});
test('a seamless loop joins without a step and carries its tail', () => {
  const s = one('sub', { r: 1.5 }); s.patterns[0]!.notes.a = [{ t: 12, d: 4, k: 57, v: 1 }]; s.tracks[0]!.clips[0]!.l = 16; s.tracks[0]!.fx = [fx('reverb', { mix: 0.8, size: 4 })]; const r = render(s, bank(), { mode: { kind: 'range', from: 0, to: 16 }, seamless: true });
  assert.equal(r.l.length, 16 * 44100 / 8); assert.ok(rms(r.l, 0, 4000) > 0.005, 'the start has no tail'); let step = 0; for (let i = 1; i < r.l.length; i++) step = Math.max(step, Math.abs(r.l[i]! - r.l[i - 1]!)); assert.ok(Math.abs(r.l[0]! - r.l[r.l.length - 1]!) <= step * 1.2, 'the seam clicks');
});
test('a loop joins too when its last notes ring on in a wide, free-running synth', () => {
  for (const k of [33, 40, 57]) { const s = one('sub', { r: 1.2, det: 18, uni: 1, cut: 500 }); s.patterns[0]!.notes.a = [{ t: 8, d: 8, k, v: 1 }]; s.tracks[0]!.clips[0]!.l = 16; const r = render(s, bank(), { mode: { kind: 'range', from: 0, to: 16 }, seamless: true }); let step = 0; for (let i = 1; i < r.l.length; i++) step = Math.max(step, Math.abs(r.l[i]! - r.l[i - 1]!)); assert.ok(Math.abs(r.l[0]! - r.l.at(-1)!) <= step * 1.05, `key ${k}: the seam jumps ${Math.abs(r.l[0]! - r.l.at(-1)!).toFixed(3)}, elsewhere at most ${step.toFixed(3)}`); }
});
test('stems have equal length and add up to the song', () => {
  const s = one('chip'); s.channels.push(channel('B', inst('fm'), '#fff', 0.8, 'b')); s.patterns.push(pattern('Q', '#fff', 16, { b: [{ t: 2, d: 3, k: 60, v: 0.8 }] }, 'q')); s.tracks[1]!.clips = [{ id: 'd', p: 'q', t: 0, l: 32, o: 0 }]; s.tracks[1]!.sends = [0.5, 0];
  const mode = { kind: 'range', from: 0, to: 32 } as const, o = { mode, masterFx: false, tail: 1 }, a = render(s, bank(), { ...o, track: s.tracks[0]!.id }), b = render(s, bank(), { ...o, track: s.tracks[1]!.id }), all = render(s, bank(), { ...o, track: '' });
  assert.equal(a.l.length, b.l.length); let d = 0; for (let i = 0; i < all.l.length; i++) d = Math.max(d, Math.abs(all.l[i]! - a.l[i]! - b.l[i]!)); assert.ok(d < 1e-4, 'off by ' + d);
});
test('mute, solo, volume automation and clip length', () => {
  const s = one('chip', { s: 1 }), m = { mode: { kind: 'range', from: 0, to: 16 } as const, tail: 0 }; s.patterns[0]!.notes.a = [{ t: 0, d: 16, k: 69, v: 1 }]; s.master.fx = [];
  s.autos = [{ id: 'x', target: 'tr/' + s.tracks[0]!.id + '/vol', t: 0, l: 16, pts: [{ x: 0, y: 1, c: 0 }, { x: 16, y: 0, c: 0 }] }]; const r = render(s, bank(), m); assert.ok(rms(r.l, 0, 8000) > 4 * rms(r.l, r.l.length - 8000)); s.autos = [];
  s.tracks[0]!.clips[0]!.l = 8; const c = render(s, bank(), m); assert.ok(rms(c.l, 0, 20000) > 0.02 && rms(c.l, 60000, 80000) < 1e-3, 'a note runs past its clip');
  s.tracks[0]!.mute = true; assert.ok(peak(render(s, bank(), m).l) === 0); s.tracks[0]!.mute = false; s.tracks[1]!.solo = true; assert.ok(peak(render(s, bank(), m).l) === 0);
});
test('all effect kinds render, vary and repeat', () => {
  for (const k of Object.keys(KINDS)) for (let seed = 1; seed < 9; seed++) { const p = roll(k, seed), a = finish(p, new Map()); sane(a, k); assert.ok(peak(a.l) > 0.5, k + ' is quiet'); assert.ok(a.l.length <= 44100 * (p.loop ?? 7), `${k} is ${a.l.length / 44100} s`); assert.deepEqual(finish(p, new Map()).l, a.l); assert.notDeepEqual(finish(vary(p, 1), new Map()).l, a.l); }
});
test('knobs convert both ways', () => { for (const g of [...Object.values(INST), ...Object.values(FX)]) for (const d of g.defs) assert.ok(Math.abs(fromUnit(d, toUnit(d, d.def)) - d.def) < 1e-6 * Math.max(1, Math.abs(d.def)), d.k); assert.equal(defaults(FX.delay.defs).time, 3); });
test('files: wav, instrument, midi', () => {
  const w = wav(tone(440, 0.1), 16); assert.equal(w.length, 44 + 8820); const m = unpackMulti(packMulti(multi()).slice().buffer); assert.equal(m.samples[0]!.l.length, 44100); assert.ok(Math.abs(m.samples[0]!.l[100]! - multi().samples[0]!.l[100]!) < 1e-4);
  const ev2 = [0, 0xff, 0x51, 3, 7, 0xa1, 0x20, 0, 0x90, 60, 100, 96, 60, 0, 0, 64, 90, 0x81, 0x40, 64, 0, 0, 0xff, 0x2f, 0], mid = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, ev2.length, ...ev2]);
  const s = parseMidi(mid.buffer); assert.equal(s.bpm, 120); assert.deepEqual(s.tracks[0]!.notes.map(n => [n.t, n.d, n.k]), [[0, 4, 60], [4, 8, 64]]); assert.throws(() => parseMidi(new ArrayBuffer(20)));
  const ev = [0, 0xff, 0x51, 3, 0x0f, 0x42, 0x40, 0, 0xb0, 7, 127, 0, 10, 0, 0, 0x90, 60, 100, 96, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 0x83, 0x60, 0x80, 60, 0, 0, 0xff, 0x2f, 0], t2 = parseMidi(new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, ev.length, ...ev]).buffer); assert.deepEqual([t2.bpm, t2.tempos, t2.tracks[0]!.vol, t2.tracks[0]!.pan], [120, 2, 1, -1], 'the tempo most of it is in, and the volume and place of its parts');
  assert.equal(songEnd(one('chip')), 32);
});
test('a busy song renders much faster than it plays', () => {
  const s = newSong('busy'); s.channels = Array.from({ length: 16 }, (_, i) => { const c = channel('c' + i, inst((['sub', 'chip', 'fm', 'drum'] as const)[i % 4]!), '#fff', 0.4, 'c' + i); c.fx = [fx('eq')]; return c; });
  s.patterns = s.channels.map((c, i) => pattern('p' + i, '#fff', 16, { [c.id]: Array.from({ length: 16 }, (_, t) => ({ t, d: 2, k: 48 + (t * 5 + i) % 24, v: 0.7 })) }, 'p' + i)); s.tracks = s.channels.map((_, i) => ({ ...newSong('x').tracks[0]!, id: 't' + i, sends: [0.3, 0.1], fx: [fx('comp'), fx('chorus')], clips: [{ id: 'k' + i, p: 'p' + i, t: 0, l: 64, o: 0 }] }));
  const t = performance.now(), r = render(s, bank(), { mode: { kind: 'range', from: 0, to: 64 }, tail: 0 }), x = r.l.length / 44.1 / (performance.now() - t); console.log('  16 channels: ' + x.toFixed(1) + 'x real time'); sane(r, 'busy'); assert.ok(x > 3);
});
test('what plays changes exactly on the bar, first beat included', () => {
  const s = one('drum', { kind: 2 }); s.master.fx = []; s.patterns[0]!.notes.a = [{ t: 0, d: 1, k: 60, v: 1 }]; s.patterns.push(pattern('Q', '#fff', 8, { a: [{ t: 0, d: 1, k: 60, v: 1 }] }, 'q')); const e = new Engine(44100), L = new Float32Array(128), R = new Float32Array(128), out: number[] = [];
  e.setSong(s); e.play({ kind: 'range', from: 0, to: 32 }, 13); e.next = { mode: { kind: 'pattern', id: 'q' }, at: 0 }; for (let i = 0; i < 300; i++) { e.process(L, R); out.push(...L); }
  const sps = 44100 / 8, at = out.findIndex(x => Math.abs(x) > 1e-5); assert.ok(e.switched && e.mode.kind === 'pattern'); assert.ok(at >= 3 * sps - 1 && at < 3 * sps + 40, `first beat at ${at}, bar at ${3 * sps}`);
  const f = new Engine(44100); f.setSong(s); f.play({ kind: 'pattern', id: 'q' }, 5); f.next = { mode: { kind: 'range', from: 16, to: 32 }, at: 20 }; for (let i = 0; i < 160; i++) f.process(L, R); assert.ok(f.pos >= 20 && f.pos < 24, 'a short pattern hands over at its end: ' + f.pos);
});
test('the metronome clicks on beats, louder in pitch on bars, and only when asked', () => {
  const s = newSong('m'), e = new Engine(44100), L = new Float32Array(128), R = new Float32Array(128); e.setSong(s); e.metro = true; e.play({ kind: 'range', from: 0, to: 64 }); const o: number[] = []; for (let i = 0; i < 700; i++) { e.process(L, R); o.push(...L); }
  const hits: number[] = []; o.forEach((x, i) => { if (Math.abs(x) > 0.01 && (!hits.length || i - hits.at(-1)! > 8000)) hits.push(i); }); assert.deepEqual(hits.map(h => Math.round(h / 22050)), [0, 1, 2, 3, 4]); assert.equal(peak(render(s, bank(), { mode: { kind: 'range', from: 0, to: 16 } }).l), 0);
});

/** A SoundFont with one instrument: below middle C a looped 220 Hz tone, from there up a short 440 Hz one, 6 dB softer. */
function font(): ArrayBuffer {
  const sr = 44100, A = 4410, by = (n: number, f: (v: DataView) => void) => { const b = new Uint8Array(n); f(new DataView(b.buffer)); return [...b]; }, le = (x: number) => [x & 255, (x >> 8) & 255, (x >> 16) & 255, (x >> 24) & 255], w = (...x: number[]) => x.flatMap(v => [v & 255, (v >> 8) & 255]), str = (t: string, n: number) => [...t.padEnd(n, '\0')].map(c => c.charCodeAt(0));
  const ck = (id: string, d: number[]) => { const o = str(id, 4).concat(le(d.length)); for (const x of d) o.push(x); if (d.length & 1) o.push(0); return o; }, list = (id: string, ...c: number[][]) => ck('LIST', str(id, 4).concat(...c)), wave = (hz: number) => (v: DataView) => { for (let i = 0; i < A; i++) v.setInt16(i * 2, Math.sin((i / sr) * hz * 2 * Math.PI) * 16000, true); };
  const head = (n: string, at: number, root: number) => [...str(n, 20), ...le(at), ...le(at + A), ...le(at + 400), ...le(at + 400 + 401 * 10 - 1), ...le(sr), root, 0, ...w(0, 1)], pgen = [...w(41, 0), ...w(0, 0)], igen = [...w(43, 0 | (59 << 8)), ...w(54, 1), ...w(53, 0), ...w(43, 60 | (127 << 8)), ...w(48, 150), ...w(53, 1), ...w(0, 0)];
  const smpl = [...by(A * 2, wave(220)), ...by(A * 2, wave(440)), ...by(92, () => {})], body = str('sfbk', 4).concat(list('INFO', ck('ifil', w(2, 1))), list('sdta', ck('smpl', smpl)), list('pdta', ck('phdr', [...str('Two tones', 20), ...w(4, 0, 0), ...le(0), ...le(0), ...le(0), ...str('EOP', 20), ...w(0, 0, 1), ...le(0), ...le(0), ...le(0)]), ck('pbag', w(0, 0, 1, 0)), ck('pmod', by(10, () => {})), ck('pgen', pgen), ck('inst', [...str('Tones', 20), ...w(0), ...str('EOI', 20), ...w(2)]), ck('ibag', w(0, 0, 3, 0, 6, 0)), ck('imod', by(10, () => {})), ck('igen', igen), ck('shdr', [...head('Low', 0, 57), ...head('High', A, 69), ...head('EOS', 0, 0)])));
  return new Uint8Array(ck('RIFF', body)).buffer;
}
test('a SoundFont is read: names, key ranges, loops, volume and pitch', () => {
  const buf = font(), f = new SoundFont(buf); assert.deepEqual(f.presets, [{ name: 'Two tones', prog: 4, bank: 0 }]); const m = unpackMulti(packMulti(f.unpack(0)).slice().buffer as ArrayBuffer);
  assert.deepEqual(m.zones.map(z => [z.kl, z.kh, z.root, z.loop]), [[0, 59, 57, 1], [60, 127, 69, 0]]); assert.ok(Math.abs(20 * Math.log10(m.zones[1]!.gain) + 6) < 0.1, 'gain ' + m.zones[1]!.gain);
  const play = (k: number) => { const s = one('multi'); s.channels[0]!.inst.sample = 'f'; s.patterns[0]!.notes.a = [{ t: 0, d: 8, k, v: 1 }]; return render(s, { samples: new Map(), multis: new Map([['f', m]]) }, { mode: { kind: 'range', from: 0, to: 16 } }); };
  const cross = (x: Float32Array, a: number, b: number) => { let n = 0; for (let i = a + 1; i < b; i++) if (x[i - 1]! < 0 && x[i]! >= 0) n++; return n / ((b - a) / 44100); };
  const low = play(57), high = play(81); assert.ok(Math.abs(cross(low.l, 2000, 40000) - 220) < 5, 'a held low A stays at 220 Hz: ' + cross(low.l, 2000, 40000)); assert.ok(Math.abs(cross(high.l, 200, 2000) - 880) < 30, 'an octave above its root: ' + cross(high.l, 200, 2000));
  assert.throws(() => new SoundFont(buf.slice(0, 9000)), /cut short/); assert.throws(() => new SoundFont(new ArrayBuffer(40)), /Not a SoundFont/);
});
