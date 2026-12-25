// A busy song live, and the starting songs. Runs alone, because it measures speed.
export default async t => {
  const { page, ok, click, key, sleep, until } = t, { newSong, channel, inst, pattern, fx } = await import('../../engine/song.ts'), h = newSong('Heavy');
  h.channels = Array.from({ length: 16 }, (_, i) => { const c = channel('c' + i, inst(['sub', 'chip', 'fm', 'drum'][i % 4]), '#6F9BD6', 0.3, 'c' + i); c.fx = [fx('eq')]; return c; });
  h.patterns = h.channels.map((c, i) => pattern('p' + i, '#6F9BD6', 16, { [c.id]: Array.from({ length: 16 }, (_, t) => ({ t, d: 2, k: 48 + (t * 5 + i) % 24, v: 0.7 })) }, 'p' + i));
  h.tracks = h.channels.map((_, i) => ({ ...newSong('x').tracks[0], id: 't' + i, sends: [0.3, 0.1], fx: [fx('comp'), fx('chorus')], clips: Array.from({ length: 16 }, (_, k) => ({ id: 'k' + i + '-' + k, p: 'p' + i, t: k * 16, l: 16, o: 0 })) }));
  await t.load(h); await t.room('Playlist'); ok(await t.count('.clip') === 256, '256 clips on 16 tracks'); await key(' '); await sleep(8500);
  const tip = await page.$eval('header .mono', e => e.dataset.tip), l = +/load (\d+)/.exec(tip)?.[1]; t.log(tip); ok(l > 0 && l < 35, 'plays with room to spare', tip); await t.shot('heavy');
  const fps = await page.evaluate(async () => { const el = document.querySelector('.play'); let n = 0, worst = 0, last = performance.now(); const t0 = last; while (performance.now() - t0 < 1500) { await new Promise(requestAnimationFrame); const now = performance.now(); worst = Math.max(worst, now - last); last = now; n++; el.scrollLeft = Math.sin(n / 12) * 400 + 400; } return { fps: Math.round(n / 1.5), worst: Math.round(worst) }; }); t.log(`scrolling while playing: ${fps.fps} frames a second, slowest ${fps.worst} ms`); ok(fps.fps > 40, 'and scrolls smoothly', JSON.stringify(fps)); await key(' ');
  await t.room('Patterns'); for (const y of ['chiptune', 'electronic', 'orchestral']) { await page.evaluate(() => [...document.querySelectorAll('header button')].find(b => b.innerText.includes('▾')).click()); await click(`New song: ${y} sounds`, '.menu button'); await click('Create'); ok(await until(async () => await t.count('.chan') > 5), `a new ${y} song`); await sleep(150); }
  t.log(`memory in use: ${((await page.metrics()).JSHeapUsedSize / 1e6).toFixed(0)} MB`);
};
