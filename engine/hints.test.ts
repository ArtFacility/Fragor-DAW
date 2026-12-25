import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chordAt, drumHints, drumOf, findKey, fit, goOn, inScale, nameChord, nextChords, roleOf, suggest, type Ctx, type Other } from './hints.ts';
import type { Note } from './types.ts';

const MAJ = [0, 2, 4, 5, 7, 9, 11], MIN = [0, 2, 3, 5, 7, 8, 10];
/** "C4 D4:2": notes in turn, all known melodies that nobody owns. */
const tune = (s: string): Note[] => { let t = 0; return s.split(' ').map(w => { const [n, d = '2'] = w.split(':'), m = /([A-G])(#?)(\d)/.exec(n!)!, k = 'C D EF G A B'.indexOf(m[1]!) + (m[2] ? 1 : 0) + (+m[3]! + 1) * 12, o = { t, d: +d, k, v: 0.8 }; t += +d; return o; }); };
const chords = (l: [number, number[]][]): Other[] => l.flatMap(([t, ks]) => ks.map(k => ({ t, d: 16, k, v: 0.8, who: 'the chords' })));
const SONGS: [string, number, number[], Note[]][] = [
  ['Ode to Joy', 7, MAJ, tune('B4 B4 C5 D5 D5 C5 B4 A4 G4 G4 A4 B4 B4:3 A4:1 A4:4 B4 B4 C5 D5 D5 C5 B4 A4 G4 G4 A4 B4 A4:3 G4:1 G4:4')], ['Twinkle', 0, MAJ, tune('C4 C4 G4 G4 A4 A4 G4:4 F4 F4 E4 E4 D4 D4 C4:4 G4 G4 F4 F4 E4 E4 D4:4')],
  ['Greensleeves', 9, MIN, tune('A4 C5:4 D5 E5:3 F5:1 E5 D5:4 B4 G4:3 A4:1 B4 C5:4 A4 A4:3 G4:1 A4 B4:4 G4 E4:4')], ['Scarborough Fair', 9, [0, 2, 3, 5, 7, 9, 10], tune('A4:4 A4 E5:4 E5 B4:3 C5:1 B4 A4:6 E5 G5 A5:4 G5 E5 F#5 D5 E5:6')], ['Frere Jacques', 5, MAJ, tune('F4 G4 A4 F4 F4 G4 A4 F4 A4 A#4 C5:4 A4 A#4 C5:4')]];
const ctx = (o: Partial<Ctx>): Ctx => ({ key: 0, scale: MAJ, keyName: 'C major', role: 'melody', notes: [], others: [], len: 128, ...o });

test('in known melodies the real next note ranks far above chance', () => {
  let place = 0, top = 0, n = 0; for (const [, key, scale, m] of SONGS) for (let i = 2; i < m.length - 1; i++) { const c = ctx({ key, scale, notes: m.slice(0, i + 1) }), real = m[i + 1]!, h = suggest(c, m[i]!, 40); assert.ok(h.every(x => inScale(c, x.k)), 'stays in key'); assert.ok(Math.abs(h[0]!.t - real.t) < 9); const at = h.findIndex(x => x.k === real.k); assert.ok(at >= 0); place += at / h.length; if (at < 5) top++; n++; }
  console.log(`  ${n} notes of ${SONGS.length} melodies: the real one is ${(place / n * 100).toFixed(0)}% down the list (chance: 50%), among the first five ${(top / n * 100).toFixed(0)}% of the time (chance: 34%)`); assert.ok(place / n < 0.25 && top / n > 0.68);
});
test('notes are judged against what sounds', () => {
  const c = ctx({ others: chords([[0, [48, 64, 67]], [16, [41, 57, 60]]]) }); assert.equal(chordAt(c, 0)?.name, 'C'); assert.equal(chordAt(c, 20)?.name, 'F'); const s = (t: number, k: number) => fit(c, t, 4, k);
  assert.ok(s(0, 72).s > s(0, 74).s && s(0, 76).s > s(0, 77).s + 0.2, 'chord notes fit better'); assert.match(s(0, 77).why, /half-step from the chords/); assert.match(s(0, 73).why, /half-step|outside/); assert.ok(s(0, 73).s < 0.35); assert.match(s(16, 69).why, /part of F/); const b = fit({ ...c, role: 'bass', others: chords([[0, [60, 64, 67]]]) }, 0, 4, 36); assert.ok(b.s > 0.7); assert.equal(b.why, 'the root of C');
});
test('chords and keys get their names', () => {
  assert.equal(nameChord([57, 60, 64].map(k => ({ k })))?.name, 'Am'); assert.equal(nameChord([43, 59, 62, 65].map(k => ({ k })))?.name, 'G7'); assert.equal(nameChord([50, 57, 62].map(k => ({ k })))?.name, 'D5'); assert.equal(nameChord([{ k: 40 }], { key: 9, scale: MIN })?.name, 'Em');
  let right = 0; for (const [name, key, scale, m] of SONGS) { const k = findKey(m), minor = scale !== MAJ; if (k[0]!.key === key && (k[0]!.scale === 'minor') === minor) right++; else console.log(`  ${name}: found ${k[0]!.key} ${k[0]!.scale}`); assert.ok(k.some(x => x.key === key && (x.scale === 'minor') === minor), name); } assert.ok(right >= 4, `${right} of 5`); assert.deepEqual(findKey([]), []);
});
test('roles, and what each is offered', () => {
  assert.equal(roleOf([], 'Sub bass'), 'bass'); assert.equal(roleOf(chords([[0, [60, 64, 67]], [16, [60, 65, 69]]]), 'x'), 'chords'); assert.equal(roleOf(tune('C5 D5 E5 F5'), 'x'), 'melody'); const start = [{ t: 0, d: 8, k: 60, v: 0.8 }], h = suggest(ctx({ role: 'chords', notes: start }), start[0]!, 4); assert.ok(h.every(x => x.t === 0)); assert.ok(h.slice(0, 3).some(x => x.k === 64 || x.k === 67), 'a chord is filled out first');
  const n = nextChords(ctx({ key: 9, scale: MIN, keyName: 'A minor' }), [57, 60, 64].map(k => ({ t: 0, d: 8, k, v: 0.8 }))); assert.ok(n.some(x => x.chord.name === 'F') && n.some(x => x.chord.name === 'G') && n.some(x => x.chord.name === 'E')); for (const x of n) assert.ok(x.keys.length === 3 && x.keys.every(k => k > 48 && k < 76), x.chord.name + x.keys);
});
test('the next bar keeps the rhythm and the key, repeats for a seed, and differs between seeds', () => {
  const [, key, scale, m] = SONGS[0]!, c = ctx({ key, scale, notes: m.filter(n => n.t < 32) }), a = goOn(c, 32, 1); assert.ok(a.length > 3 && a.every(n => n.t >= 32 && n.t < 48 && inScale(c, n.k))); assert.deepEqual(goOn(c, 32, 1), a); assert.ok(new Set([1, 2, 3, 4, 5].map(s => goOn(c, 32, s).map(n => n.k).join())).size > 3); assert.deepEqual(goOn(ctx({}), 0, 1), []);
  let near = 0, all = 0; for (let s = 0; s < 20; s++) { const b = goOn(c, 32, s); b.forEach((n, i) => { if (i) { all++; if (Math.abs(n.k - b[i - 1]!.k) <= 4) near++; } }); } assert.ok(near / all > 0.65, `mostly small steps: ${near / all}`);
});
test('drums: beats where they belong', () => {
  assert.deepEqual(drumHints('snare', [], [], 16, 2).map(h => h.t), [4, 12]); assert.equal(drumHints('kick', [], [], 16)[0]!.t, 0); assert.deepEqual(drumHints('kick', [0, 4], [], 16, 2).map(h => h.t).sort((a, b) => a - b), [8, 12]); assert.ok(!drumHints('kick', [0], [{ t: 8, drum: 'snare' }], 16, 1).some(h => h.t === 8)); assert.equal(drumOf('Closed hat'), 'hat'); assert.equal(drumOf('Thing', 1), 'snare');
});
