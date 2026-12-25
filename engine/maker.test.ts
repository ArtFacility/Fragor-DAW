import assert from 'node:assert/strict';
import { test } from 'node:test';
import { INST } from './defs.ts';
import { Engine } from './engine.ts';
import { loudest, peakOf } from './loud.ts';
import { breedMake, KINDS, levelled, macro, MACROS, MORE, newMake, nudgeMake, playMake, setMacro, type Make } from './maker.ts';
import { apply, diff } from './ops.ts';
import { render } from './render.ts';
import { channel, inst, migrate, newSong, whole } from './song.ts';
import type { Instrument } from './types.ts';

const inRange = (i: Instrument, what: string) => { for (const x of [i, ...(i.more ?? []).map(m => m.inst)]) for (const d of INST[x.type].defs) { const v = x.p[d.k]!; assert.ok(v >= d.min - 1e-9 && v <= d.max + 1e-9 && (!d.opts || Number.isInteger(v)), `${what}: ${x.type}.${d.k} = ${v}`); } assert.ok((i.more ?? []).length <= MORE); };
const fine = (m: Make, what: string) => { const s = playMake(m, KINDS[m.kind]!.phrase), pk = peakOf(s); assert.ok(Number.isFinite(pk) && pk > 0.01 && pk < 2.5, `${what}: peak ${pk}`); for (const x of s.l) assert.ok(Number.isFinite(x), what); };

test('every kind of instrument gives sounds that can be heard, all about as loud', () => {
  const far: string[] = []; for (const k of Object.keys(KINDS)) for (const seed of [1, 2, 3]) { const m = levelled(newMake(k, seed)); inRange(m.inst, k); fine(m, `${k} ${seed}`); const root = KINDS[k]!.phrase === 'Bass line' ? 40 : 60, l = loudest(playMake(m, 'One note', undefined, root, 1)); if (l < -27 || l > -12) far.push(`${k} ${seed}: ${l.toFixed(1)}`); }
  assert.deepEqual(far, []);
});
test('the same seed gives the same instrument', () => { const cut = (m: Make) => JSON.stringify([m.inst, m.fx.map(f => [f.type, f.p])]); for (const k of Object.keys(KINDS)) assert.equal(cut(newMake(k, 5)), cut(newMake(k, 5))); });
test('children stay within the knobs, and differ', () => {
  const ks = Object.keys(KINDS); for (let i = 0; i < 60; i++) { const a = newMake(ks[i % ks.length]!, i), b = newMake(ks[(i * 7) % ks.length]!, i + 9); for (const c of [breedMake(a, b, i, 1), breedMake(a, null, i, 0.4), nudgeMake(a, i)]) { inRange(c.inst, a.kind); assert.notEqual(JSON.stringify(c.inst), JSON.stringify(a.inst)); } } fine(levelled(breedMake(newMake('Pad', 1), newMake('Bell', 2), 3, 0.8)), 'a cross');
});
test('the plain sliders go all the way, back again, and keep layers apart', () => {
  for (const k of Object.keys(KINDS)) { const i = newMake(k, 4).inst; MACROS.forEach((_, m) => { const was = macro(i, m); if (was === undefined) return; for (const to of [0, 0.3, 1]) { const n = setMacro(i, m, to); inRange(n, k); assert.ok(Math.abs(macro(n, m)! - to) < 0.02, `${k} ${MACROS[m]!.name} ${to}: ${macro(n, m)}`); } }); }
});

const two = (): Instrument => ({ ...inst('sub', { cut: 4000, wide: 0 }), more: [{ inst: inst('fm', { ratio: 3 }), vol: 0.6, pan: -1, tune: 12 }] });
test('layers sound together, at their own place, pitch and strength', () => {
  const one = playMake({ inst: { ...two(), more: [] }, fx: [] }, 'One note'), both = playMake({ inst: two(), fx: [] }, 'One note'), off = playMake({ inst: { ...two(), more: [{ ...two().more![0]!, off: true }] }, fx: [] }, 'One note');
  assert.deepEqual(off.l.slice(0, 4000), one.l.slice(0, 4000), 'a layer that is off changes nothing'); let l = 0, r = 0; for (let i = 0; i < 20000; i++) { l += Math.abs(both.l[i]! - one.l[i]!); r += Math.abs(both.r![i]! - one.r![i]!); } assert.ok(l > 100 && r < l * 0.001, `left ${l}, right ${r}`);
});
test('a slide takes every layer along, letting go ends them all, and a changed layer is heard', () => {
  const s = newSong('x'), c = { ...channel('c', two(), '#fff'), id: 'c' }, e = new Engine(44100), L = new Float32Array(128), R = new Float32Array(128); s.channels = [c]; s.patterns[0]!.notes = { c: [{ t: 0, d: 4, k: 60, v: 0.8 }, { t: 2, d: 1, k: 67, v: 0.8, s: true }] }; e.setSong(s); e.play({ kind: 'pattern', id: s.patterns[0]!.id });
  e.process(L, R); assert.equal(e.voices.filter(v => v.alive).length, 2); const cur = () => e.voices.filter(v => v.alive).map(v => Math.round((v as unknown as { cur: number }).cur)).sort(); assert.deepEqual(cur(), [60, 72]); for (let i = 0; i < 44100 * 0.45 / 128; i++) e.process(L, R); assert.deepEqual(cur(), [67, 79]); e.stop();
  for (let i = 0; i < 400; i++) e.process(L, R); assert.equal(e.voices.filter(v => v.alive).length, 0, 'nothing hangs'); e.noteOn('c', 60, 0.8, 5); e.process(L, R); assert.equal(e.voices.filter(v => v.alive).length, 2); e.setSong({ ...s, channels: [{ ...c, inst: { ...c.inst, more: [] } }] }); e.process(L, R); assert.equal(e.voices.filter(v => v.alive).length, 1, 'a removed layer is silent'); e.noteOff(5); for (let i = 0; i < 400; i++) e.process(L, R); assert.equal(e.voices.filter(v => v.alive).length, 0);
});
test('layers travel through saving, older songs and shared editing', () => {
  const s = newSong('x'); s.channels[3]!.inst = two(); const back = migrate(JSON.parse(JSON.stringify(s))); assert.deepEqual(back.channels[3]!.inst, whole(two())); const less = JSON.parse(JSON.stringify(s)); delete less.channels[3].inst.more[0].inst.p.fine; assert.equal(migrate(less).channels[3]!.inst.more![0]!.inst.p.fine, 3, 'a knob added later gets its usual value');
  const b = structuredClone(back); b.channels[3]!.inst.more![0]!.inst.p.ratio = 5; b.channels[3]!.inst.more![0]!.vol = 0.2; const st = diff(back, b); assert.equal(st.length, 2, JSON.stringify(st)); assert.deepEqual(apply(back, st), b); const c = structuredClone(b); c.channels[3]!.inst.more!.push({ inst: inst('drum'), vol: 1, pan: 0, tune: 0 }); assert.deepEqual(apply(b, diff(b, c)), c); const d = structuredClone(c); delete d.channels[3]!.inst.more; assert.deepEqual(apply(c, diff(c, d)), d);
  const a = render(back, { samples: new Map(), multis: new Map() }, { mode: { kind: 'range', from: 0, to: 16 } }); assert.ok(a.l.length);
});
