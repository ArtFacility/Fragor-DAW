// The Patterns room: steps, the piano roll, sounds, and what plays.
export default async t => {
  const { page, ok, click, key, sleep, until } = t;
  ok((await t.text()).includes('Channel rack') && !(await page.$('.play')), 'opens on patterns, without the playlist'); await t.shot('patterns-empty');
  for (const n of [1, 5, 9, 13]) await page.click(`[aria-label="Kick step ${n}"]`); for (const n of [5, 13]) await page.click(`[aria-label="Snare step ${n}"]`); await key(' ');
  ok(await until(async () => (await t.pos()) > 0), 'Space plays the pattern'); ok(await until(() => page.$eval('header .mono', e => parseInt(e.dataset.tip.split('. ')[1]) > 0)), 'notes sound');
  ok(await until(() => page.$eval('.steps .hot', e => { const b = e.getBoundingClientRect(), r = e.parentElement.getBoundingClientRect(); return b.x >= r.x && b.right <= r.right + 1 && b.y >= r.y; })), 'the playing step lights up in its place');
  await click('Bass', '.chan .who'); let r = await t.roll(); for (const [s, k] of [[0.2, 57], [4.2, 60], [8.2, 57], [12.2, 52]]) await page.mouse.click(r.X(s), r.Y(k));
  let s = await t.song(); const bass = s.channels[3].id, notes = d => d.patterns[0].notes[bass] ?? []; ok(notes(s).map(n => [n.t, n.k]).join() === '0,57,4,60,8,57,12,52', 'notes land where the mouse is', JSON.stringify(notes(s))); ok(s.patterns[0].notes[s.channels[0].id].length === 4, 'steps are saved');
  await t.drag(r.X(0.3), r.Y(57), r.X(2.3), r.Y(59)); s = await t.song(); ok(notes(s)[0].t === 2 && notes(s)[0].k === 59, 'a note drags', JSON.stringify(notes(s)[0])); await key('z', 'Control'); s = await t.song(); ok(notes(s)[0].t === 0 && notes(s)[0].k === 57, 'undo takes the whole drag back');
  await page.mouse.click(r.X(12.3), r.Y(52), { button: 'right' }); s = await t.song(); ok(notes(s).length === 3, 'right-click erases'); ok(await t.playing(), 'the music never stopped');
  await t.dnd('Acid', '.chan:nth-of-type(4)'); await t.dnd('Bell', '.drop'); s = await t.song(); ok(s.channels[3].inst.label === 'Acid' && notes(s).length === 3, 'dropping a sound swaps it and keeps the notes'); ok(s.channels.length === 6, 'dropping below adds a channel'); await key(' ');

  // The playhead.
  await click('Bass', '.chan .who').catch(() => click('Acid', '.chan .who')); r = await t.roll(); await page.mouse.click(r.X(8), r.y + 10); await sleep(400); ok(await t.pos() === 8, 'a click in the ruler moves the playhead and it stays', await t.pos()); await key(' '); await sleep(150); let p = await t.pos(); ok(p >= 8 && p < 13, 'playing starts there', p); await key(' '); await sleep(250); ok(await t.pos() === 8, 'stopping returns to it', await t.pos());
  await key('ArrowLeft'); ok(await t.pos() === 4, 'arrow keys step a beat', await t.pos()); await key('Home'); ok(await t.pos() === 0, 'Home goes to the start');

  // Patterns, and playing the song from here.
  await click('New pattern'); ok(await t.count('.pats .pat') === 2, 'a new pattern'); await click('Duplicate this pattern'); ok(await t.count('.pats .pat') === 3, 'and a copy'); await page.click('.pats .pat');
  await click('Metronome'); await click('Metronome'); await page.focus('canvas.roll'); await key('F', 'Shift'); ok(!(await page.$('.rack')) && (await t.box('canvas.roll')).height > 780, 'the piano roll fills the window'); await t.shot('patterns-full'); await key('Escape'); ok(!!(await page.$('.rack')), 'Escape brings the rest back');
  { const h = (await t.box('canvas.roll')).height, g = await t.box('.grip'); await t.drag(g.x + 300, g.y + 4, g.x + 300, g.y - 76); const h2 = (await t.box('canvas.roll')).height; ok(Math.abs(h2 - h - 80) < 6, 'the edge between the panels drags', `${h} ${h2}`); await page.reload({ waitUntil: 'networkidle0' }); ok(Math.abs((await t.box('canvas.roll')).height - h2) < 2, 'and is remembered'); await sleep(300); ok((await t.api('api/library')).items.length === 1, 'reloading right after a change makes no second copy'); }
  await page.hover('header [aria-label="Undo"]'); await t.shot('patterns');
};
