import assert from 'node:assert/strict';
import { test } from 'node:test';
import { INST, between, blends, defaults, fromUnit, toUnit } from './defs.ts';
import { Engine } from './engine.ts';
import { addSoft, breedMake, dropSoft, hasSoft, KINDS, MACROS, newMake, nudgeMake, playMake, setMacro } from './maker.ts';
import { apply, diff } from './ops.ts';
import { render, type Bank } from './render.ts';
import { channel, inst, migrate, newSong, pattern } from './song.ts';
import type { Instrument, InstType, Multi, Params, Sample, Song } from './types.ts';
import { Voice } from './voice.ts';

const tone = (f: number, sr = 44100): Sample => ({ sr, l: Float32Array.from({ length: sr }, (_, i) => Math.sin(2 * Math.PI * f * i / sr) * 0.5 + Math.sin(2 * Math.PI * f * 9 * i / sr) * 0.2) });
const multi: Multi = { name: 'M', samples: [tone(440)], zones: [{ kl: 0, kh: 127, vl: 0, vh: 127, root: 69, tune: 0, scale: 1, gain: 1, pan: 0, s: 0, ls: 1000, le: 41000, loop: 1, a: 0.001, h: 0, d: 0.1, su: 1, r: 0.1, cut: 20000, res: 0 }] };
const bank: Bank = { samples: new Map([['x', tone(261.6)]]), multis: new Map([['m', multi]]) }, TYPES = Object.keys(INST) as InstType[];
const of = (t: InstType, p: Params = {}): Instrument => inst(t, p, undefined, t === 'sample' ? 'x' : t === 'multi' ? 'm' : undefined);
/** Two notes of the same strength on one instrument. */
const song = (i: Instrument, v: number): Song => { const s = newSong('t'); s.channels = [channel('A', i, '#fff', 0.8, 'a')]; s.patterns = [pattern('P', '#fff', 16, { a: [{ t: 0, d: 3, k: 57, v }, { t: 5, d: 2, k: 64, v }] }, 'p')]; s.tracks[0]!.clips = [{ id: 'c', p: 'p', t: 0, l: 16, o: 0 }]; return s; };
const sound = (s: Song) => render(s, bank, { mode: { kind: 'range', from: 0, to: 16 }, tail: 0.5, quiet: true }), same = (a: Sample, b: Sample, what: string) => { assert.equal(a.l.length, b.l.length, what); for (let i = 0; i < a.l.length; i++) if (a.l[i] !== b.l[i] || (a.r ?? a.l)[i] !== (b.r ?? b.l)[i]) assert.fail(`${what}: differs at ${i}: ${a.l[i]} and ${b.l[i]}`); }, differ = (a: Sample, b: Sample, what: string) => assert.ok(a.l.some((x, i) => x !== b.l[i]), what);
/** Some places well away from the usual ones, for every knob that blends. */
const far = (t: InstType): Params => Object.fromEntries(INST[t].defs.filter(d => blends(d) && !['start', 'end'].includes(d.k)).map(d => { const u = toUnit(d, d.def); return [d.k, fromUnit(d, u > 0.5 ? u - 0.35 : u + 0.3)]; }));

test('the hardest note is the instrument as it is, and a soft end that stands nowhere else changes nothing', () => {
  for (const t of TYPES) { const i = of(t), soft = far(t); same(sound(song({ ...i, soft }, 1)), sound(song(i, 1)), t + ' at full strength'); same(sound(song({ ...i, soft: {} }, 0.4)), sound(song(i, 0.4)), t + ' with an empty soft end'); same(sound(song({ ...i, soft: { ...i.p } }, 0.4)), sound(song(i, 0.4)), t + ' with both ends the same'); }
});
test('a note in between has its knobs in between, evenly along their travel', () => {
  for (const t of TYPES) for (const v of [0.25, 0.5, 0.8]) { const i = of(t), soft = far(t), p = { ...i.p }; for (const d of INST[t].defs) if (soft[d.k] !== undefined) p[d.k] = between(d, soft[d.k]!, i.p[d.k]!, v); same(sound(song({ ...i, soft }, v)), sound(song({ ...i, p }, v)), `${t} at ${v}`); differ(sound(song({ ...i, soft }, v)), sound(song(i, v)), `${t} at ${v} is not the hard one`); }
  const cut = INST.sub.defs.find(d => d.k === 'cut')!; assert.ok(Math.abs(between(cut, 200, 3200, 0.5) - 800) < 0.01, 'halfway between 200 and 3200 Hz is 800, as the ear has it'); assert.equal(between(cut, 200, 3200, 1.3), 3200);
});
test('choices are the same at every strength', () => { const i = of('sub'), odd = { w1: 3, w2: 2, uni: 2, oct: 2 }; same(sound(song({ ...i, soft: odd }, 0.3)), sound(song(i, 0.3)), 'waves, layers and octaves'); const d = of('drum'); same(sound(song({ ...d, soft: { kind: 3 } }, 0.3)), sound(song(d, 0.3)), 'the kind of a drum'); });
test('extra layers have a soft end of their own', () => {
  const low = of('fm', { index: 1 }), i: Instrument = { ...of('sub'), more: [{ inst: low, vol: 0.7, pan: 0.2, tune: 12 }] }, d = INST.fm.defs.find(x => x.k === 'index')!, half = { ...low, p: { ...low.p, index: between(d, 8, 1, 0.5) } }; const soft = { ...i, more: [{ ...i.more![0]!, inst: { ...low, soft: { index: 8 } } }] };
  same(sound(song(soft, 0.5)), sound(song({ ...i, more: [{ ...i.more![0]!, inst: half }] }, 0.5)), 'a layer at half strength'); same(sound(song(soft, 1)), sound(song(i, 1)), 'a layer at full strength');
});
test('an automated knob follows its automation at every strength, the others still blend', () => {
  const i = of('sub'), run = (x: Instrument) => { const s = song(x, 0.4); s.autos = [{ id: 'z', target: 'ch/a/p/cut', t: 0, l: 16, pts: [{ id: 'p1', x: 0, y: 0.3, c: 0 }, { id: 'p2', x: 16, y: 0.9, c: 0 }] }]; return sound(s); };
  same(run({ ...i, soft: { cut: 60 } }), run(i), 'the automated one'); const res = INST.sub.defs.find(d => d.k === 'res')!; same(run({ ...i, soft: { cut: 60, res: 0.9 } }), run({ ...i, p: { ...i.p, res: between(res, 0.9, i.p.res!, 0.4) } }), 'and one beside it');
});
test('a held note follows the knobs while they are turned, and a key played by hand counts its strength', () => {
  const L = new Float32Array(128), R = new Float32Array(128), take = (e: Engine, n: number) => { const o: number[] = []; for (let i = 0; i < n; i++) { L.fill(0); R.fill(0); e.process(L, R); o.push(...L); } return o; }, i = of('sub', { s: 1 }), at = (x: Instrument, y: Instrument) => { const e = new Engine(44100); e.setSong(song(x, 0.5)); e.noteOn('a', 57, 0.5, 1); take(e, 60); e.setSong(song(y, 0.5)); return take(e, 60); }, d = INST.sub.defs.find(x => x.k === 'cut')!, mid = (s: number, h: number): Instrument => ({ ...i, p: { ...i.p, cut: between(d, s, h, 0.5) } });
  assert.deepEqual(at({ ...i, soft: { cut: 300 } }, { ...i, soft: { cut: 9000 } }), at(mid(300, i.p.cut!), mid(9000, i.p.cut!)));
});
test('what is exported is what is played, whatever the size of the blocks', () => {
  const i = { ...addSoft(of('sub', { glide: 0.05 })) }, s = song(i, 0.35), a = sound(s), e = new Engine(44100), L = new Float32Array(128), R = new Float32Array(128); e.setSong(migrate(structuredClone(s))); e.play({ kind: 'range', from: 0, to: 16 }, -1, false); for (let n = 0; n < 300; n++) { e.process(L, R); assert.deepEqual([...L], [...a.l.subarray(n * 128, n * 128 + 128)]); }
});
test('a voice keeps one set of knobs and works it out again only when something changed', () => {
  const v = new Voice(), hard = defaults(INST.sub.defs), soft = { cut: 100 }, a = v.blend('sub', hard, soft, 0.5, hard, null); const was = a.cut; a.cut = -1; assert.equal(v.blend('sub', hard, soft, 0.5, hard, null), a); assert.equal(a.cut, -1, 'nothing changed, nothing done'); assert.equal(v.blend('sub', hard, { ...soft }, 0.5, hard, null), a, 'the same object, so nothing is allocated'); assert.equal(a.cut, was); assert.equal(v.blend('drum', defaults(INST.drum.defs), {}, 0.5, defaults(INST.drum.defs), null).cut, undefined, 'and nothing of another kind stays behind');
});
test('every ready kind gets a soft end that is heard, and children, nudges and sliders carry it along', () => {
  const bright = (i: Instrument, v: number) => { const s = song(i, v), a = sound({ ...s, master: { ...s.master, fx: [] } }).l; let d = 0, e = 0; for (let k = 1; k < a.length; k++) { d += (a[k]! - a[k - 1]!) ** 2; e += a[k]! ** 2; } return d / Math.max(e, 1e-12); }, parts = (i: Instrument) => [i, ...(i.more ?? []).map(m => m.inst)], inside = (i: Instrument, what: string) => { for (const x of parts(i)) for (const d of INST[x.type].defs) { const s = x.soft?.[d.k]; assert.ok(s === undefined || (blends(d) && s >= d.min - 1e-9 && s <= d.max + 1e-9), `${what}: ${x.type}.${d.k} = ${s}`); } };
  let duller = 0, all = 0; for (const k of Object.keys(KINDS)) { const m = newMake(k, 3), i = addSoft(m.inst), n = { ...m, inst: i }; assert.ok(hasSoft(i) && parts(i).every(x => x.soft)); assert.deepEqual(dropSoft(i), m.inst, 'taken away again'); assert.deepEqual(addSoft(i), i, 'given once'); inside(i, k); if (m.inst.type !== 'chip') { all++; if (bright(i, 0.2) < bright(m.inst, 0.2)) duller++; }
    for (const [what, c] of [['child', breedMake(n, { ...newMake('Pad', 2) }, 4, 1)], ['nudge', nudgeMake(n, 5)]] as const) { assert.ok(c.inst.soft, `${k}: ${what}`); inside(c.inst, `${k} ${what}`); } MACROS.forEach((_, j) => { for (const to of [0, 0.5, 1]) inside(setMacro(i, j, to), k); }); assert.ok(!hasSoft(breedMake(m, null, 4, 1).inst)); }
  assert.ok(duller >= all * 0.9, `${duller} of ${all} are duller when soft`); const s = playMake(newMake('Bass', 1), 'Soft, middle, hard'); assert.ok(s.l.every(Number.isFinite));
});
test('a soft end survives saving, opening and editing together', () => {
  const a = song(of('sub'), 0.5), b = structuredClone(a); b.channels[0]!.inst = addSoft(b.channels[0]!.inst); b.channels[0]!.inst.soft!.cut = 123; assert.deepEqual(apply(structuredClone(a), diff(a, b)), b); assert.deepEqual(migrate(JSON.parse(JSON.stringify(b))).channels[0]!.inst.soft, b.channels[0]!.inst.soft); assert.deepEqual(apply(structuredClone(b), diff(b, a)), a);
});
