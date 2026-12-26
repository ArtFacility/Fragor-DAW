import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loopOf } from './capture.ts';
import { hz } from './dsp.ts';
import { blank, blur, BRUSHES, cell, checked, dab, H, holds, isBlank, KEY, line, MAX, move, multiOf, pack, paintMulti, planOf, quickly, renderPaint, startOf, STARTS, takeOf, unpack, W, type Cells, type Picture } from './paint.ts';
import { breed, sound } from './effect.ts';
import { breedMake, newMake, nudgeMake } from './maker.ts';
import { render } from './render.ts';
import { newLayer, renderSfx, safe, vary, type Layer, type Patch } from './sfx.ts';
import { channel, inst, newSong, pattern } from './song.ts';

const same = (a: ArrayLike<number> | null, b: ArrayLike<number> | null) => !!a && !!b && a.length === b.length && Array.prototype.every.call(a, (x: number, i: number) => x === b[i]); // not deepEqual: it would write out what differs in a hundred thousand numbers
const pic = (draw: (c: Cells) => void, o: Partial<Picture> = {}): Picture => { const c = blank(); draw(c); return { len: 1, px: pack(c), ...o }; }, peak = (a: Float32Array) => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0), rms = (a: Float32Array, i = 0, j = a.length) => Math.sqrt(a.subarray(i, j).reduce((s, x) => s + x * x, 0) / Math.max(1, j - i));
/** How strong a pitch is, over a smooth window. */
const level = (a: Float32Array, f: number, i = 0, j = a.length, sr = 44100) => { let c = 0, s = 0, w = 0; for (let k = i; k < j; k++) { const h = 0.5 - 0.5 * Math.cos(2 * Math.PI * (k - i) / (j - i)), p = 2 * Math.PI * f * k / sr; c += a[k]! * h * Math.cos(p); s += a[k]! * h * Math.sin(p); w += h; } return 2 * Math.hypot(c, s) / w; };
/** The strongest pitch near f, and how many cents it is away. */
const off = (a: Float32Array, f: number, i?: number, j?: number) => { let best = 0, at = 0; for (let c = -60; c <= 60; c += 2.5) { const v = level(a, f * Math.pow(2, c / 1200), i, j); if (v > best) { best = v; at = c; } } return at; };

test('a picture packs and opens again, small, and anything else is refused', () => {
  let s = 1; const rnd = () => (s = Math.imul(s, 1103515245) + 12345 & 0x7fffffff) / 0x7fffffff, noise = blank().map(() => Math.floor(rnd() * 16)), few = blank().map(() => (rnd() < 0.01 ? 9 : 0));
  for (const c of [blank(), noise, few, blank().fill(15), ...Object.keys(STARTS).map(n => unpack(startOf(n).px)!)]) { const p = pack(c); assert.ok(p.length <= MAX, String(p.length)); assert.ok(same(unpack(p), c)); }
  for (const n of Object.keys(STARTS)) assert.ok(startOf(n).px.length < 20000, `${n}: ${startOf(n).px.length}`);
  for (const bad of [null, 5, '', 'r', 'x' + pack(few).slice(1), pack(few).slice(0, -5), pack(noise).slice(0, 999), 'r' + '!'.repeat(20), 'r' + 'A'.repeat(MAX + 1), pack(few) + pack(few), '__proto__']) assert.equal(unpack(bad), null, String(bad).slice(0, 20));
  assert.equal(checked({ len: 1 }), null); assert.equal(checked('x'), null); assert.deepEqual(checked({ px: pack(few), len: 1e9, let: -4, snap: 'yes', evil: 1 }), { px: pack(few), len: 8, let: 0.01 });
});
test('a painted line has the pitch it was painted at, within 5 cents', () => {
  for (const plane of [0, 1]) for (const [row, size] of [[KEY, 0], [KEY, 2], [KEY + 14, 1], [KEY + 48, 3], [KEY + 77, 2]] as const) { const a = renderPaint(pic(c => line(c, plane, 0, row, W - 1, row, size, 12)), 220), f = 220 * Math.pow(2, (row - KEY) / 24); assert.ok(Math.abs(off(a, f, 8000, 40000)) <= 5, `${BRUSHES[plane]} row ${row} size ${size}: ${off(a, f, 8000, 40000)}`); }
  const up = renderPaint(pic(c => line(c, 0, 0, KEY, W - 1, KEY + 48, 1, 12)), 220); for (const u of [0.25, 0.5, 0.75]) { const f = 220 * Math.pow(2, 2 * u), i = Math.round(u * 44100); assert.ok(Math.abs(off(up, f, i - 1500, i + 1500)) < 45, `a line that rises is at ${off(up, f, i - 1500, i + 1500)} cents at ${u}`); }
  const fx = renderPaint(pic(c => line(c, 0, 0, 74, W - 1, 74, 1, 12), { wide: true }), 1); assert.ok(Math.abs(off(fx, 40 * Math.pow(2, 74 * 9 / (H - 1)), 8000, 40000)) <= 5, 'and in an effect');
});
test('overtones are in tune on every key', () => {
  const p = pic(c => { for (const n of [1, 2.03, 2.9, 5.1, 7.05]) line(c, 0, 0, KEY + 24 * Math.log2(n), W - 1, KEY + 24 * Math.log2(n), 1, 13); }, { snap: true }); for (const key of [36, 48, 60, 72, 84]) { const a = renderPaint(p, hz(key)); for (const n of [1, 2, 3, 5, 7]) if (hz(key) * n < 15000) assert.ok(Math.abs(off(a, hz(key) * n, 6000, 38000)) <= 5, `key ${key}, overtone ${n}: ${off(a, hz(key) * n, 6000, 38000)}`); }
  const full = pic(c => { for (let r = KEY - 2; r < KEY + 70; r++) for (let x = 0; x < W; x++) c[cell(0, r, x)] = 12; }, { snap: true }), a = renderPaint(full, 200); for (const n of [1, 2, 3, 4, 5, 6]) assert.ok(level(a, 200 * n, 6000, 38000) > 0.01, 'a filled area has overtone ' + n); for (const f of [300, 500, 700]) assert.ok(level(a, f, 6000, 38000) < 0.002, 'and nothing between them: ' + f);
  const m = paintMulti('t', p), s = newSong('t'), c = channel('A', inst('multi', {}, undefined, 'm'), '#fff', 0.8, 'a'); s.channels = [c]; for (const k of [57, 58, 62, 71]) { s.patterns = [pattern('P', '#fff', 16, { a: [{ t: 0, d: 8, k, v: 0.8 }] }, 'p')]; const o = render(s, { samples: new Map(), multis: new Map([['m', m]]) }, { mode: { kind: 'pattern', id: 'p' }, tail: 0, quiet: true }); assert.ok(Math.abs(off(o.l, hz(k), 6000, 34000)) <= 5, `played in a song, key ${k}: ${off(o.l, hz(k), 6000, 34000)}`); }
});
test('nothing painted is silence, and a full picture does not clip', () => {
  assert.equal(peak(renderPaint(pic(() => {}), 220)), 0); assert.ok(isBlank(pic(() => {}))); assert.equal(paintMulti('x', pic(() => {})).zones.length, 0); assert.ok(!isBlank(startOf('Pipe')));
  const all = pic(c => { c.fill(15); }, { len: 0.6 }); for (const q of [all, { ...all, snap: true }, { ...all, wide: true }]) { const a = renderPaint(q, q.wide ? 1 : 110); assert.ok(a.every(Number.isFinite) && peak(a) <= 1 && peak(a) > 0.1, String(peak(a))); }
  for (const n of Object.keys(STARTS)) { const p = startOf(n), a = renderPaint(p, p.wide ? 1 : 261.6); assert.ok(a.every(Number.isFinite) && peak(a) > 0.02 && peak(a) <= 1, `${n}: ${peak(a)}`); assert.ok(Math.abs(a.at(-1)!) < 0.001, n + ' ends in silence'); }
});
test('each brush does what its name says', () => {
  const f = 440, of = (plane: number, seed = 1) => renderPaint(pic(c => line(c, plane, 20, KEY, 100, KEY, 2, 13)), f, { seed }), [soft, sharp, bubbly, noise] = [0, 1, 2, 3].map(p => of(p)) as [Float32Array, Float32Array, Float32Array, Float32Array], i = Math.round(20 / W * 44100);
  assert.ok(level(soft, 880) < level(soft, 440) * 0.01, 'soft is one pure tone'); assert.ok(level(sharp, 880) > level(sharp, 440) * 0.08, 'sharp has overtones'); assert.ok(rms(sharp, i, i + 90) > rms(soft, i, i + 90) * 3, 'and starts at once'); assert.ok(rms(sharp, i, i + 1000) > rms(sharp, i + 9000, i + 10000) * 1.2, 'harder than it goes on');
  let quiet = 0; for (let k = i; k < i + 26000; k += 200) if (rms(bubbly, k, k + 200) < 0.004) quiet++; assert.ok(quiet > 5 && peak(bubbly) > 0.05, `bubbles have gaps: ${quiet}`); const band = (a: Float32Array, lo: number, hi: number) => { let s = 0; for (let q = lo; q < hi; q += 7) s += level(a, q, i + 2000, i + 24000) ** 2; return s; }; assert.ok(band(noise, 390, 490) > band(noise, 800, 900) * 8 && band(noise, 390, 490) > band(noise, 200, 300) * 4, 'noise is a band around its place');
  assert.ok(same(of(2), of(2)), 'always the same'); assert.ok(!same(of(2), of(2, 9)) && !same(of(3), of(3, 9)), 'but for another seed'); assert.equal(peak(soft.subarray(0, i - 10)), 0, 'silent before it starts');
});
test('painting somewhere else leaves the bubbles where they were', () => { const a = renderPaint(pic(c => line(c, 2, 0, KEY, 60, KEY, 2, 13)), 300), b = renderPaint(pic(c => { line(c, 2, 0, KEY, 60, KEY, 2, 13); line(c, 0, 90, 100, 120, 100, 1, 9); }), 300); for (let i = 0; i < 15000; i++) assert.ok(Math.abs(a[i]! - b[i]!) < 1e-6); });
test('an instrument that holds goes round without a click, on every key', () => {
  for (const n of ['Pipe', 'Choir']) { const p = startOf(n); assert.ok(holds(p)); const m = paintMulti(n, p); assert.equal(m.samples.length, 13); for (const z of m.zones) { assert.equal(z.loop, 1, n); const x = m.samples[z.s]!.l; let step = 0; for (let i = z.ls + 1; i < z.le - 1; i++) step = Math.max(step, Math.abs(x[i]! - x[i - 1]!)); assert.ok(Math.abs(x[z.ls]! - x[z.le - 1]!) <= step * 1.5, `${n} key ${z.root}: ${Math.abs(x[z.ls]! - x[z.le - 1]!)} and ${step}`); assert.ok(z.ls / 44100 >= p.len + 0.2, 'it goes round in what no longer changes'); } }
  const pluck = paintMulti('Pluck', startOf('Pluck')); assert.ok(pluck.zones.every(z => !z.loop)); assert.ok(!holds(pic(c => line(c, 0, 0, KEY, 60, KEY, 1, 9), { hold: true })), 'silence at the end has nothing to hold');
  const zones = [...paintMulti('z', startOf('Pluck')).zones].sort((a, b) => a.kl - b.kl); assert.equal(zones[0]!.kl, 0); assert.equal(zones.at(-1)!.kh, 127); for (let i = 1; i < zones.length; i++) assert.equal(zones[i]!.kl, zones[i - 1]!.kh + 1, 'no key is left out'); assert.ok(loopOf(takeOf(startOf('Pipe'), 60).s, planOf(startOf('Pipe')).hold, 1.2).ls > 0);
});
test('drawing: a dab, rubbing out, blurring and moving', () => {
  const c = blank(); dab(c, 1, 50, 60, 4, 12); assert.equal(c[cell(1, 60, 50)], 12); assert.ok(c[cell(1, 63, 50)]! > 0 && c[cell(1, 63, 50)]! < 12); assert.equal(c[cell(0, 60, 50)], 0); const b = blur(c); assert.ok(b[cell(1, 60, 50)]! <= 12 && b[cell(1, 60, 53)]! >= c[cell(1, 60, 53)]!); const m = move(c, 5, -3); assert.equal(m[cell(1, 57, 55)], 12); assert.equal(move(c, 200, 0).every(v => !v), true); dab(c, 0, 50, 60, 8, 0); assert.ok(c.every(v => !v), 'the eraser takes every plane'); for (const [x, y] of [[-5, -5], [W + 5, H + 5], [0, 0], [W - 1, H - 1]] as const) dab(c, 0, x, y, 9, 15);
});
test('one key is ready at once, the rest soon after', () => { const p = startOf('Choir'); let t = performance.now(); const q = quickly('q', p); const one = performance.now() - t; assert.ok(q.zones.length === 1 && q.zones[0]!.kl === 0 && q.zones[0]!.kh === 127); t = performance.now(); multiOf('all', p, [takeOf(p, 24)], { ...planOf(p), hi: 24 }); console.log(`       first key ${one.toFixed(0)} ms, another ${(performance.now() - t).toFixed(0)} ms`); assert.ok(one < 700, String(one)); });
test('a painted layer in a sound effect: pitch, length, variations, loops, and damaged pictures', () => {
  const l = (p: Partial<Layer> = {}): Layer => ({ ...newLayer('paint', 'P', 'p'), cut: 100, attack: 0.001, pic: pic(c => line(c, 0, 0, 74, W - 1, 74, 1, 12), { wide: true, len: 0.8 }), ...p }), patch = (x: Layer, o: Partial<Patch> = {}): Patch => ({ kind: '', seed: 3, shape: [50, 0, 50, 0, 0, 50, 0, 0], layers: [x], spread: 35, count: 4, ...o }), bank = new Map(), f = 40 * Math.pow(2, 74 * 9 / (H - 1));
  const a = renderSfx(patch(l()), bank); assert.ok(Math.abs(off(a, f, 6000, 30000)) <= 5 && Math.abs(a.length / 44100 - 0.8) < 0.06, String(a.length / 44100)); const up = renderSfx(patch(l({ pitch: 7, decay: 50 })), bank); assert.ok(Math.abs(off(up, f * Math.pow(2, 7 / 12), 3000, 15000)) <= 5 && up.length < a.length * 0.6, 'higher and shorter, each on its own');
  const b = patch({ ...l(), pic: startOf('Stream') }); assert.ok(!same(renderSfx(vary(b, 1), bank), renderSfx(vary(b, 2), bank)), 'variations differ'); assert.ok(same(sound(b, bank).l, sound(structuredClone(b), bank).l), 'the same patch, the same sound'); const loop = renderSfx(patch(l(), { loop: 2 }), bank); assert.equal(loop.length, 88200); assert.ok(peak(loop) > 0.05);
  const kid = breed(b, null, 4, 1); assert.ok('layers' in kid && sound(kid, bank).l.every(Number.isFinite)); const bad = patch(l({ pic: { len: 1, px: 'rubbish' } })); assert.equal(peak(renderSfx(bad, bank)), 0); assert.equal(safe(bad).layers[0]!.pic, undefined); assert.ok(sound(safe(bad), bank).l.length > 0); assert.equal(renderSfx(patch(l({ pic: 5 as never })), bank).length > 0, true);
});
test('a painted first sound stays painted through nudges and children', () => { const m = { kind: '', seed: 1, inst: { ...inst('multi'), sample: '~paint' }, fx: [], paint: startOf('Bell') }; assert.equal(nudgeMake(m, 4).paint, m.paint); assert.equal(breedMake(m, { ...newMake('Pad', 1) }, 4, 1).paint, m.paint); assert.equal('paint' in nudgeMake(newMake('Pad', 1), 2), false); });
