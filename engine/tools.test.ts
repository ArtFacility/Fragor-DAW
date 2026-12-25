import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FX, defaults } from './defs.ts';
import { makeFx } from './fx.ts';
import { level, loudest, Meter, overall, peakOf } from './loud.ts';
import { render } from './render.ts';
import { atHits, evenly } from './slice.ts';
import { channel, fx, inst, newSong, pattern, track } from './song.ts';
import type { Instrument, Note, Sample, Song } from './types.ts';

const none = { samples: new Map(), multis: new Map() }, n = (t: number, k = 60, d = 1): Note => ({ t, d, k, v: 0.8 });
function song(parts: [Instrument, Note[]][], len = 16): Song { const s = newSong('t'), cs = parts.map(([i], x) => channel('c' + x, i, '#fff')), p = pattern('p', '#fff', len, Object.fromEntries(parts.map(([, l], x) => [cs[x]!.id, l])), 'p'); const t = track('t', '#fff'); t.clips = [{ id: 'c', p: 'p', t: 0, l: len, o: 0 }]; return { ...s, channels: cs, patterns: [p], tracks: [t], sends: [], master: { name: 'M', vol: 0.8, fx: [] } }; }
const all = (s: Song, to = 16, bank: Parameters<typeof render>[1] = none) => render(s, bank, { mode: { kind: 'range', from: 0, to }, tail: 1 }), rms = (s: Sample, a: number, b: number) => { let e = 0; const i = Math.round(a * s.sr), j = Math.round(b * s.sr); for (let q = i; q < j; q++) e += (s.l[q] ?? 0) ** 2; return Math.sqrt(e / (j - i)); };

test('channels in one group cut each other off, without a click', () => {
  const s = song([[inst('drum', { kind: 2, decay: 1.6 }), [n(0)]], [inst('drum', { kind: 2, decay: 0.05 }), [n(4)]]]), free = all(s); s.channels.forEach(c => { c.cut = 1; }); const cut = all(s); assert.ok(rms(free, 0.53, 0.6) > 6 * rms(cut, 0.58, 0.6)); assert.ok(rms(cut, 0.6, 0.7) < rms(free, 0.6, 0.7) / 5, `${rms(cut, 0.6, 0.7)} beside ${rms(free, 0.6, 0.7)}`); assert.ok(Math.abs(rms(cut, 0.1, 0.4) - rms(free, 0.1, 0.4)) < 1e-6);
  const p = song([[inst('sub', { s: 1, r: 2, w1: 3, w2: 3, env: 0 }), [n(0, 60, 2)]], [inst('drum', { kind: 2 }), [n(4)]]]); p.channels.forEach(c => { c.cut = 2; }); p.channels[1]!.vol = 0; const x = all(p).l; let jump = 0; for (let i = 20000; i < 24000; i++) jump = Math.max(jump, Math.abs(x[i]! - x[i - 1]!)); assert.ok(jump < 0.03, String(jump)); const c = song([[inst('sub', { s: 1 }), [n(0, 60, 4), n(0, 64, 4), n(0, 67, 4)]]]), before = all(c); c.channels[0]!.cut = 1; assert.ok(Math.abs(rms(all(c), 0.1, 0.4) - rms(before, 0.1, 0.4)) < 1e-6, 'a chord does not cut itself');
});
test('a track dips when the kick hits, also when the kick is muted or left out of a stem', () => {
  const s = song([[inst('sub', { s: 1, a: 0.001 }), [n(0, 60, 16)]], [inst('drum', { kind: 0 }), [n(4), n(8)]]]), [pad, kick] = s.channels; pad!.fx = [{ ...fx('duck', { amt: 0.9, time: 4 }), src: kick!.id }]; kick!.mute = true; const o = all(s), base = rms(o, 0.2, 0.45); assert.ok(rms(o, 0.51, 0.53) < base * 0.4, 'dips'); assert.ok(rms(o, 0.9, 0.98) > base * 0.75, 'comes back'); assert.ok(rms(o, 1.01, 1.03) < base * 0.4, 'and again');
  const two = track('kick', '#fff'); s.patterns.push(pattern('k', '#fff', 16, { [kick!.id]: [n(4)] }, 'k')); delete s.patterns[0]!.notes[kick!.id]; two.clips = [{ id: 'k', p: 'k', t: 0, l: 16, o: 0 }]; s.tracks.push(two); kick!.mute = false; const stem = render(s, none, { mode: { kind: 'range', from: 0, to: 16 }, track: s.tracks[0]!.id }); assert.ok(rms(stem, 0.51, 0.53) < rms(stem, 0.2, 0.45) * 0.4, 'the stem dips too');
});
test('one clip can be moved in pitch, quieter or silent', () => {
  const s = song([[inst('sub', { w1: 3, w2: 3, env: 0, s: 1, det: 0 }), [n(0, 60, 16)]], [inst('drum', { kind: 4 }), [n(0)]]]), hz = (x: Sample) => { let c = 0; for (let i = 11025; i < 33075; i++) if (x.l[i - 1]! < 0 && x.l[i]! >= 0) c++; return c * 2; }, base = all(s), clip = s.tracks[0]!.clips[0]!; const b = rms(base, 0.5, 1); clip.v = 0.5; assert.ok(Math.abs(rms(all(s), 0.5, 1) / b - 0.5) < 0.01); delete clip.v; delete s.patterns[0]!.notes[s.channels[1]!.id]; const f = hz(all(s)); clip.k = 12; assert.ok(Math.abs(hz(all(s)) / f - 2) < 0.03); clip.mute = true; assert.equal(peakOf(all(s)), 0);
});
test('slices: found at the hits, one to a key', () => {
  const sr = 22050, l = new Float32Array(sr * 2), at = [0, 0.5, 0.9, 1.5]; at.forEach((t, h) => { for (let i = 0; i < sr * 0.2; i++) l[Math.round(t * sr) + i]! += Math.sin(i * (0.1 + h * 0.13)) * Math.exp(-i / 900) * (h === 2 ? 0.4 : 0.9); }); const smp = { sr, l }, cuts = atHits(smp, 0.5); assert.deepEqual(cuts.map(c => Math.round(c * 20)), at.map(t => Math.round(t * 10))); assert.deepEqual(evenly(4), [0, 0.25, 0.5, 0.75]);
  const i = { ...inst('sample', {}, 'x', 'x'), cuts }, s = song([[i, [n(0, 61, 8), n(8, 63, 8)]]]), o = render(s, { samples: new Map([['x', smp]]), multis: new Map() }, { mode: { kind: 'range', from: 0, to: 16 }, tail: 1 }), z = (a: number) => { let c = 0; for (let q = Math.round((a + 0.01) * 44100); q < (a + 0.08) * 44100; q++) if (o.l[q - 1]! < 0 && o.l[q]! >= 0) c++; return c / 0.07 * Math.PI * 2 / sr; }; assert.ok(Math.abs(z(0) - 0.23) < 0.03, String(z(0))); assert.ok(Math.abs(z(1) - 0.49) < 0.05, String(z(1))); assert.ok(rms(o, 0.45, 0.6) < 1e-4, 'a slice ends where the next begins');
});
test('the new rooms: as long as asked, no ringing tone, not much dearer than the first', () => {
  const cost: string[] = [], run = (kind: number, size: number, sec: number) => { const u = makeFx('reverb', 44100, kind), p = { ...defaults(FX.reverb.defs), mix: 1, size, damp: 0.1, kind }, c = { sr: 44100, sps: 5512, pos: 0 }, N = Math.round(sec * 44100 / 128) * 128, L = new Float32Array(N), R = new Float32Array(N); L[0] = R[0] = 1; const t = performance.now(); for (let i = 0; i < N; i += 128) u.run(L.subarray(i, i + 128), R.subarray(i, i + 128), 128, p, c); return { sr: 44100, l: L, r: R, ms: performance.now() - t }; }; run(0, 2, 4); run(2, 2, 4);
  for (const kind of [0, 1, 2, 3]) { const o = run(kind, 2, 4), db = (t: number) => 20 * Math.log10(rms(o, t, t + 0.1)), fall = (db(0.3) - db(1.3)); cost.push(`${FX.reverb.defs.find(d => d.k === 'kind')!.opts![kind]} ${(o.ms / 40).toFixed(1)}%`); if (kind) { assert.ok(fall > 22 && fall < 42, `${kind}: falls ${fall} dB a second`); let corr = 0, a = 0, b = 0; for (let i = 8820; i < 30000; i++) { corr += o.l[i]! * o.r![i]!; a += o.l[i]! ** 2; b += o.r![i]! ** 2; } assert.ok(Math.abs(corr / Math.sqrt(a * b)) < 0.35, 'wide'); assert.ok(o.l.every(Number.isFinite) && peakOf(o) < 1.2); } }
  console.log('  load of one reverb: ' + cost.join(', '));
});
test('five or seven layers: in tune, wider, about as loud', () => {
  const one = (uni: number) => all(song([[inst('sub', { uni, wide: 1, det: 20, mix: 0.8, s: 1 }), [n(0, 57, 16)]]])), side = (s: Sample) => { let a = 0, b = 0; for (let i = 4000; i < 80000; i++) { a += (s.l[i]! - s.r![i]!) ** 2; b += (s.l[i]! + s.r![i]!) ** 2; } return a / b; }, base = one(0); for (const u of [1, 2]) { const o = one(u); assert.ok(Math.abs(loudest(o) - loudest(base)) < 3.5, `${loudest(o)} beside ${loudest(base)}`); assert.ok(side(o) > 0.12, String(side(o))); }
});
test('music can be brought to a level; the live meter agrees', () => {
  const s = song([[inst('sub', { s: 1 }), [n(0, 48, 4), n(4, 55, 4), n(8, 60, 8)]], [inst('drum', { kind: 0 }), [n(0), n(4), n(8), n(12)]]]), o = render(s, none, { mode: { kind: 'range', from: 0, to: 16 }, seamless: true }), m = new Meter(44100); for (let k = 0; k < 2; k++) for (let i = 0; i + 128 <= o.l.length; i += 128) m.add(o.l.subarray(i, i + 128), o.r!.subarray(i, i + 128)); assert.ok(Math.abs(m.now - overall(o)) < 1, `${m.now} and ${overall(o)}`);
  for (const t of [-20, -16, -12]) { const { s: x } = level(o, t, true); assert.ok(Math.abs(overall(x) - t) < 1.3, `${t}: ${overall(x)}`); assert.ok(peakOf(x) <= 0.8915); assert.equal(x.l.length, o.l.length); const joint = Math.abs(x.l[0]! - x.l.at(-1)!); let most = 0; for (let i = 1; i < x.l.length; i++) most = Math.max(most, Math.abs(x.l[i]! - x.l[i - 1]!)); assert.ok(joint <= most, 'the loop still joins'); }

});
test('ready-made sounds: in tune, equally loud, no clicks', async () => {
  const { PRESETS } = await import('../web/src/presets.ts'), { keyOf, play, want } = await import('../tools/level-presets.ts'); let count = 0; const bad: string[] = [], lows = /bass|sub|drone|acid|reese|growl|slap|rubber|brass/i;
  for (const g of PRESETS) for (const x of g.items) {
    count++; const k = keyOf(g.group, x.name), o = play(x.inst, k), off = loudest(o) - want(g.group, x.name); if (Math.abs(off) > 1.2) bad.push(`${x.name}: ${off.toFixed(1)} dB off`); if (!o.l.every(Number.isFinite)) bad.push(x.name + ' breaks'); let dc = 0; for (const v of o.l) dc += v; if (Math.abs(dc / o.l.length) > 0.05) bad.push(x.name + ' leans to one side'); let end = 0; for (const v of o.l.slice(-200)) end = Math.max(end, Math.abs(v)); if (end > 0.002) bad.push(`${x.name} is cut off at its end`);
    if (g.group === 'Drums' || /arpeggio|octave|power|jump|sweep/i.test(x.name)) continue; const f = 440 * 2 ** ((k - 69) / 12), at = Math.round((lows.test(x.name) ? 0.25 : 0.2) * o.sr), N = 8192, d = o.l.slice(at, at + N * 2); let best = 0, by = 0; const amp = (h: number) => { let a = 0, b = 0; for (let i = 0; i < N * 2; i++) { const w = 0.5 - 0.5 * Math.cos(Math.PI * i / N); a += d[i]! * w * Math.cos(6.28318530718 * h * i / o.sr); b += d[i]! * w * Math.sin(6.28318530718 * h * i / o.sr); } return Math.hypot(a, b); };
    for (const m of [0.5, 1, 2]) for (let c = -90; c <= 90; c += 6) { const a = amp(f * m * 2 ** (c / 1200)); if (a > best) { best = a; by = c; } } if (Math.abs(by) > (x.inst.p.det! > 25 ? 31 : 24)) bad.push(`${x.name}: ${by} cents off`);
  }
  assert.deepEqual(bad, []); console.log(`  ${count} ready-made sounds in tune and level`);
});
