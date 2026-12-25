// A long session squeezed into a minute (longer: SOAK=<rounds>): the same work over and over must not use ever more memory. Runs alone.
export default async t => {
  const { page, ok, click, key, sleep } = t, rounds = +(process.env.SOAK ?? 12), cdp = await page.createCDPSession(), use = async () => { await sleep(300); await cdp.send('HeapProfiler.collectGarbage'); await cdp.send('HeapProfiler.collectGarbage'); const m = await page.metrics(); return { mb: m.JSHeapUsedSize / 1e6, nodes: m.Nodes, listeners: m.JSEventListeners }; };
  const load = async () => +/load (\d+)/.exec(await page.$eval('header .mono', e => e.dataset.tip))?.[1]; await click('Ready figures: beats, basslines, chords'); await click('Adventure'); await sleep(300); if (!(await t.playing())) await key(' ');
  const round = async i => {
    await t.room('Patterns'); await page.evaluate(async () => { const l = [...document.querySelectorAll('.steps button')].slice(0, 16); for (let i = 0; i < 48; i++) { l[i % l.length].click(); await new Promise(r => setTimeout(r, 4)); } });
    const R = await t.roll(); for (let k = 0; k < 6; k++) await page.mouse.click(R.X((k * 5 + i) % 60) + 3, R.y + 60 + k * 14); for (let k = 0; k < 8; k++) await key('z', 'Control');
    await t.room('Playlist'); const l = await t.box('.trk[data-track] .lane'); for (let k = 0; k < 4; k++) await page.mouse.click(l.x + k * 320 + 5, l.y + 20); await t.key('a', 'Control'); await key('Delete');
    await t.room('Effects'); await click(['Splat', 'Coin', 'Glass', 'Wind'][i % 4] === 'Coin' ? 'Hit' : ['Splat', 'Hit', 'Glass', 'Wind'][i % 4]); await click('Evolve'); await sleep(400); await click('Back to the sound'); await t.room('Library'); await key('?'); await key('Escape');
  };
  for (let i = 0; i < 6; i++) await round(i); const a = await use(); for (let i = 0; i < rounds; i++) await round(i); const b = await use(); await t.room('Patterns'); await sleep(500);
  t.log(`after 6 rounds ${a.mb.toFixed(1)} MB, ${a.nodes} nodes, ${a.listeners} listeners; after ${rounds} more ${b.mb.toFixed(1)} MB, ${b.nodes} nodes, ${b.listeners} listeners; audio load ${await load()}%`);
  ok(b.mb < a.mb * 1.25 + 4, 'memory stays level', `${a.mb.toFixed(1)} -> ${b.mb.toFixed(1)} MB`); ok(b.nodes < a.nodes * 1.3 + 500 && b.listeners < a.listeners * 1.3 + 100, 'and so do the page and its listeners', JSON.stringify([a, b])); ok(await t.playing(), 'the music never stopped');
};
