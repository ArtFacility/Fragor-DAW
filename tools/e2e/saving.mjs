// The server going away, two windows at once, and MIDI import.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
export default async t => {
  const { page, ok, click, sleep, until } = t; t.expect = /ERR_CONNECTION_REFUSED|409/;
  await page.click('[aria-label="Kick step 1"]'); await t.song(); t.kill(); await sleep(300); await page.click('[aria-label="Kick step 3"]'); ok(await until(async () => (await t.text('header')).includes('server unreachable'), 6000), 'says when the server is gone');
  await page.goto('about:blank'); await t.start(); await t.open(); await sleep(400); let s = await t.song(); ok(s.patterns[0].notes[s.channels[0].id].some(n => n.t === 2), 'the unsaved change came back after reopening');
  const p2 = await t.browser.newPage(); await t.open(p2); await sleep(500); await p2.click('[aria-label="Hat step 1"]'); await sleep(2800); await page.bringToFront(); await page.click('[aria-label="Hat step 2"]'); ok(await until(async () => (await t.api('api/library')).items.filter(i => i.kind === 'song').length === 2), 'two windows: both versions are kept'); await p2.close();
  const { packMulti } = await import('../../engine/sf2.ts'), post = async (p, m, b) => t.api(p, { method: m, body: b }), it = await post('api/items', 'POST', JSON.stringify({ kind: 'inst', name: 'Test piano', tags: ['piano'], data: { bank: 0, prog: 0 } }));
  const f = packMulti({ name: 'x', samples: [{ sr: 44100, l: Float32Array.from({ length: 44100 }, (_, i) => Math.sin(i * 0.0627)) }], zones: [{ kl: 0, kh: 127, vl: 0, vh: 127, root: 69, tune: 0, scale: 1, gain: 1, pan: 0, s: 0, ls: 100, le: 44000, loop: 1, a: 0.001, h: 0, d: 1, su: 1, r: 0.1, cut: 20000, res: 0 }] }); await post(`api/items/${it.id}/files/i.frgi?key=${it.id}&offset=0&total=${f.length}`, 'PUT', f);
  const ev = [0, 0xc0, 0, 0, 0x90, 60, 100, 0x83, 0x60, 60, 0, 0, 64, 90, 0x83, 0x60, 64, 0, 0, 0xff, 0x2f, 0], mid = join(t.dir, 'Tune.mid'); writeFileSync(mid, Buffer.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, ev.length, ...ev]));
  await t.room('Library'); await click('Refresh'); await sleep(300); const [ch] = await Promise.all([page.waitForFileChooser(), click('Import MIDI')]); await ch.accept([mid]); ok(await until(async () => (await t.text('header')).includes('Tune') && await t.count('.clip') === 1), 'a MIDI file opens as a song in the playlist');
  await t.key(' '); ok(await until(() => page.$eval('header .mono', e => parseInt(e.dataset.tip.split('. ')[1]) > 0)), 'and it sounds'); await t.key(' '); s = await t.song(); ok(s.channels[0].inst.type === 'multi', 'with the recorded instrument', s.channels[0].inst.type);
};
