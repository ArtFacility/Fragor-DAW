// The Playlist room: clips, sections, mixer, automation, export.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
export default async t => {
  const { page, ok, click, key, sleep, until } = t;
  for (const n of [1, 5, 9, 13]) await page.click(`[aria-label="Kick step ${n}"]`); await click('New pattern'); for (const n of [1, 7, 11]) await page.click(`[aria-label="Hat step ${n}"]`); await key(' '); await t.room('Playlist');
  ok(await t.playing(), 'changing room keeps the music running'); ok(await t.count('.cards .pat') === 2 && !(await page.$('.rack')), 'the patterns wait beside the playlist'); await key(' ');
  const lane = async i => (await page.$$('.trk[data-track] .lane'))[i].boundingBox(), Z = 5, at = async (i, s) => { const l = await lane(i); return [l.x + s * Z + 2, l.y + 25]; }, put = async (i, s) => page.mouse.click(...await at(i, s)), clips = d => d.tracks.map(k => k.clips.map(c => c.t));
  await put(1, 16); await click('Pattern 1', '.cards .pat'); for (const s of [0, 16, 32]) await put(0, s); let s = await t.song(); ok(JSON.stringify(clips(s).slice(0, 2)) === '[[0,16,32],[16]]', 'clicking places clips', JSON.stringify(clips(s)));
  { const [x, y] = await at(0, 36), [x2, y2] = await at(2, 52); await t.drag(x, y, x2, y2); s = await t.song(); ok(s.tracks[2].clips[0]?.t === 48, 'a clip drags to another track', JSON.stringify(clips(s))); }
  await key('ArrowLeft'); s = await t.song(); ok(s.tracks[2].clips[0]?.t === 44, 'arrow keys move the chosen clip', JSON.stringify(clips(s))); await key('ArrowRight');
  await t.shot('playlist');

  // The playhead goes where it is put, stopped or playing.
  const R = await t.box('.ruler .mono'), mark = async (a, b = a) => t.drag(R.x + a * Z, R.y + 12, R.x + b * Z, R.y + 12);
  await mark(16); await sleep(400); ok(await t.pos() === 16, 'stopped: a click moves the playhead and it stays', await t.pos()); await mark(16, 40); await sleep(400); ok(await t.pos() === 40, 'stopped: dragging moves it and it stays', await t.pos());
  await key(' '); await sleep(200); let p = await t.pos(); ok(p >= 40 && p < 45, 'playing starts there', p); await key(' '); await sleep(250); ok(await t.pos() === 40, 'stopping goes back to where it started', await t.pos()); await key('ArrowLeft'); ok(await t.pos() === 36, 'arrow keys step a beat', await t.pos()); await key('ArrowLeft', 'Shift'); ok(await t.pos() === 32, 'and with Shift a bar', await t.pos());
  await key(' '); await mark(4); await sleep(150); p = await t.pos(); ok(p >= 4 && p < 9, 'playing: a click jumps there', p); await key('Home'); await sleep(80); p = await t.pos(); ok(p < 4, 'Home goes to the start', p); await key(' ');

  // Sections loop with a click and play on with another.
  { const r = await t.box('.ruler > div:last-child > div'); await t.drag(r.x + 85, r.y + 8, r.x + 100, r.y + 8); ok(await t.count('.sec') === 1, 'a section is drawn'); await page.click('.sec'); await sleep(350); ok(await t.pos() === 16 && !!(await page.$('.sec.on')), 'a click loops it', await t.pos()); await key(' '); await sleep(2600); p = await t.pos(); ok(p >= 16 && p < 32, 'and it repeats', p); await page.click('.sec'); ok(!(await page.$('.sec.on')) && await t.playing(), 'another click plays on'); await key(' '); }

  // Opening a clip and coming back.
  await page.click('[aria-label="Tracks"] .clip', { count: 2 }); await sleep(200); ok(!!(await page.$('canvas.roll')), 'double-clicking a clip opens its notes'); await click('Playlist', '.pats button'); ok(await until(() => page.$('.play')), 'and one button leads back');
  await key(' '); await t.room('Patterns'); await key(' ', 'Shift'); ok(await t.playing(), 'Shift+Space plays the song from the Patterns room'); await sleep(2300); ok((await t.text('header')).includes('the song'), 'and says so'); await key(' '); await t.room('Playlist'); if (await t.playing()) await key(' ');

  await click('Effects', '.side button'); await t.dnd('Reverb', '.trk[data-track] .head'); s = await t.song(); ok(s.tracks[0].fx[0]?.type === 'reverb', 'dropping puts an effect on a track'); await click('Patterns', '.side button');
  for (const n of ['Mixer', 'Track effects', 'Game preview']) { if (!(await page.$eval('.edit', (e, n) => [...e.querySelectorAll('button.on')].some(b => b.innerText.trim() === n), n))) await click(n); await sleep(150); await t.shot('playlist-' + n.toLowerCase().replace(' ', '-')); }
  await click('Track effects'); await page.click('.body .kn', { button: 'right' }); await click('Automate this knob', '.menu button'); ok((await t.text('.play')).includes('volume'), 'a knob gets an automation lane'); await click('Fold away'); ok((await t.box('.edit')).height < 50, 'the panel folds away'); await key('F', 'Shift'); ok(!(await page.$('.edit')) && (await t.box('.play')).height > 780, 'the playlist fills the window'); await t.shot('playlist-full'); await key('Escape');

  // Export, with a seamless loop and stems, into the library.
  await click('Export the song, loops or stems'); await page.evaluate(() => { for (const x of [...document.querySelectorAll('.dialog label')].filter(l => /whole song|one file per track/.test(l.innerText))) x.click(); }); await t.shot('export'); await click('Export to the library');
  const mus = await until(async () => (await t.api('api/library')).items.find(i => i.kind === 'music' && i.data?.seconds && i.files.some(f => f.name.endsWith('_loop.ogg')) && !i.data.x), 40000), names = mus ? mus.files.map(f => f.name) : []; ok(names.some(n => n.endsWith('_loop.ogg')) && names.some(n => n.includes('_stem_')), 'an export has a loop and stems', names.join());
  if (mus) { const o = Buffer.from(await (await fetch(`${t.base}api/items/${mus.id}/files/${encodeURIComponent(names.find(n => n.endsWith('.ogg')))}`)).arrayBuffer()); ok(o.subarray(0, 4).toString() === 'OggS', 'as real OGG'); writeFileSync(join(t.shots, 'export.ogg'), o); }
};
