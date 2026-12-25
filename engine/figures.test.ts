import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Engine } from './engine.ts';
import { example } from './examples.ts';
import { beat, FIGURES, lay, road } from './figures.ts';
import { chordAt, fit, inScale, type Ctx } from './hints.ts';
import { overall, peakOf } from './loud.ts';
import { render, songEnd } from './render.ts';
import { flat, review } from './review.ts';
import { newSong, pattern } from './song.ts';
import { styleSong, STYLES } from '../web/src/styles.ts';
import { SCALES } from '../web/src/presets.ts';

const drum = (c: { inst: { type: string }; name: string }) => c.inst.type === 'drum' || /Kick|Noise/.test(c.name), song = (style: string) => example(style, styleSong(style, style, '', () => undefined));
test('every figure lands in the key, in its range, in every scale', () => {
  for (const f of FIGURES) for (const [name, scale] of Object.entries(SCALES)) for (const key of [0, 4, 9]) {
    if (f.part === 'drums') { const b = beat(f, 32); assert.ok(Object.values(b).every(l => l.length && l.every(n => n.t < 32))); continue; }
    const l = lay(f, { key, scale, len: 64 }); assert.ok(l.length >= 4 && l.every(n => n.t + n.d <= 64 && n.v > 0)); const [lo, hi] = f.part === 'bass' ? [33, 62] : [50, 93]; assert.ok(l.every(n => n.k >= lo! && n.k <= hi!), `${f.name} ${name}: ${l.map(n => n.k)}`); if (scale.length === 7 && name !== 'harmonic minor') assert.ok(l.every(n => inScale({ key, scale }, n.k)), `${f.name} in ${name}`);
  }
});
test('a figure follows the chords that are there', () => {
  const [Am, F] = road('Chiptune', { key: 9, scale: SCALES.minor! }); assert.equal(Am!.name + F!.name, 'AmF'); const l = lay(FIGURES.find(f => f.name === 'Pedal')!, { key: 9, scale: SCALES.minor!, len: 32, chord: b => (b ? Am! : F!) }); assert.deepEqual(l.map(n => n.k % 12), [5, 9]);
});
test('the example songs are whole: they fit their own key and chords, sound, and stay under the ceiling', () => {
  for (const style of Object.keys(STYLES)) {
    const s = song(style), all = flat(s), end = songEnd(s); assert.ok(end >= 16 * 20 && s.sections.length >= 4); const lead = all.filter(n => /Lead|Clarinet/.test(n.c.name)); let poor = 0; for (const n of lead) { const c: Ctx = { key: s.key, scale: SCALES[s.scale]!, keyName: '', role: 'melody', notes: [], others: all.filter(x => x.c.id !== n.c.id && !drum(x.c)).map(x => ({ ...x, who: x.c.name })), len: end }; if (n.t % 4 === 0 && fit(c, n.t, n.d, n.k, lead.filter(x => x.t < n.t), chordAt(c, n.t)).s < 0.3) poor++; }
    assert.ok(poor <= lead.length * 0.08, `${style}: ${poor} of ${lead.length} notes on a beat clash`); const o = render(s, { samples: new Map(), multis: new Map() }, { mode: { kind: 'range', from: 0, to: end } }), p = peakOf(o), l = overall(o); console.log(`  ${style}: ${(end * 15 / s.bpm).toFixed(0)} s, ${all.length} notes, ${l.toFixed(1)} LUFS, peak ${p.toFixed(2)}; remarks: ${review(s, drum).map(r => r.text).join(' ') || 'none'}`); assert.ok(p <= 1 && p > 0.3 && l > -24 && l < -8);
  }
});
test('what is missing: says what is wrong, and nothing about what is right', () => {
  const s = newSong('x'); assert.match(review(s, drum)[0]!.text, /Nothing is written/); const [kick, , , bass, lead] = s.channels.map(c => c.id) as string[], n = (t: number, k: number, d = 4) => ({ t, d, k, v: 0.8 }); s.patterns = [pattern('Tune', '#fff', 16, { [lead!]: [n(0, 72), n(4, 74), n(8, 76)] }, 'a'), pattern('Low', '#fff', 16, { [bass!]: [n(0, 36, 16)] }, 'b'), pattern('Bad', '#fff', 16, { [lead!]: [n(0, 73, 16)] }, 'c')]; assert.match(review(s, drum)[0]!.text, /playlist is empty/);
  const clip = (p: string, t: number, l = 16) => ({ id: p + t, p, t, l, o: 0 }); s.tracks[0]!.clips = [clip('a', 0, 256)]; const t = review(s, drum).map(r => r.text).join('\n'); assert.match(t, /no bass anywhere/); assert.match(t, /Bars 1 to 16 are the same bar/); assert.match(t, /2 patterns are written but not in the playlist/); s.tracks[1]!.clips = [clip('b', 0, 64)]; assert.match(review(s, drum).map(r => r.text).join(), /No bass under bars 5 to 16/);
  s.tracks[0]!.clips = [clip('c', 0, 32)]; const r = review(s, drum).find(x => /rub/.test(x.text))!; assert.match(r.text, /Bass and Lead|Lead and Bass/); assert.equal(r.t, 0); s.tracks[0]!.clips = [clip('a', 0), clip('a', 64)]; assert.match(review(s, drum).map(x => x.text).join(), /^((?!Silence).)*$/s); s.tracks[1]!.clips = []; assert.match(review(s, drum)[0]!.text, /Silence in bars 2 to 4/); s.channels.find(c => c.id === kick)!.solo = true; assert.match(review(s, drum).map(x => x.text).join(), /solo|empty/);
});
test('counting in: a bar of clicks, then the pattern from its start', () => {
  const s = newSong('c'); s.patterns[0]!.notes = { [s.channels[4]!.id]: [{ t: 0, d: 2, k: 72, v: 1 }] }; const e = new Engine(44100), L = new Float32Array(128), R = new Float32Array(128); e.setSong(s); e.play({ kind: 'pattern', id: s.patterns[0]!.id }, 0, true, 16); assert.ok(Math.abs(e.pos + 16) < 1e-6); let clicks = 0, quiet = 0, first = 99; for (let i = 0; i < 44100 * 2.2 / 128; i++) { const at = e.pos; e.process(L, R); const p = Math.max(...L.map(Math.abs)); if (p > 0.05) { if (quiet > 20 && at < -0.2) clicks++; quiet = 0; } else quiet++; if (first === 99 && e.voices.some(v => v.alive)) first = at; } assert.equal(clicks, 3); assert.ok(first > -0.2 && first <= 0, String(first)); // the first click has no quiet before it
});
