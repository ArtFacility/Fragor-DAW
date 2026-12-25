// The Effects room and the library: a request answered, a sound used as an instrument.
export default async t => {
  const { page, ok, click, sleep, until } = t, sounds = async () => (await t.api('api/library')).items.filter(i => i.kind === 'sound');
  await fetch(t.base + 'agent/request', { method: 'POST', body: JSON.stringify({ project: 'Night Market', name: 'Wet splat', note: 'for the tomato', max: 0.5, variations: 3 }) });
  await t.room('Library'); await click('Refresh'); await click('Make it'); await click('Splat'); await sleep(200); await t.shot('effects');
  const pad = await t.box('.moodpad'), far = []; await page.mouse.move(pad.x + 20, pad.y + pad.height - 20); await page.mouse.down(); for (const [x, y] of [[0.15, 0.85], [0.5, 0.5], [0.9, 0.1], [0.1, 0.05], [0.6, 0.95], [0.4, 0.3]]) { await page.mouse.move(pad.x + x * pad.width, pad.y + y * pad.height); await sleep(60); const i = await t.box('.moodpad i'); far.push(Math.round(Math.hypot(i.x + i.width / 2 - pad.x - x * pad.width, i.y + i.height / 2 - pad.y - y * pad.height) * 10) / 10); } await page.mouse.up(); ok(Math.max(...far) < 3, 'the dot on the mood pad stays under the cursor', far.join(' px, ')); await click('Undo'); await sleep(150);
  await click('Save');
  ok(await until(async () => (await sounds()).some(i => i.data?.variations && i.files.length === 6), 20000), 'the sound is saved with the three variations asked for'); ok(await until(async () => (await t.api('agent/requests')).at(0)?.status === 'done'), 'and answers the request');
  await click('Glass'); await sleep(200); await click('Save and use as an instrument'); ok(await until(async () => await t.count('.chan') === 6, 15000), 'a sound becomes a channel'); ok((await sounds()).length === 2, 'a new kind does not replace the saved sound');
  // Another sound is started while the last one is still being saved over a slow line.
  await t.room('Effects'); await click('Splat'); await sleep(200); await page.evaluate(() => { const f = window.fetch; window.fetch = async (...a) => { if (a[1]?.method && a[1].method !== 'GET') await new Promise(r => setTimeout(r, 150)); return f(...a); }; });
  await click('Save'); await sleep(100); await click('Retro'); await click('Coin'); ok(await until(async () => (await sounds()).length === 3 && (await sounds()).some(i => i.name === 'Splat' && i.files.length), 20000), 'a slow save goes on while another sound is started');
  await click('Save'); await until(async () => (await sounds()).length === 4, 20000); const l = await sounds(); ok(l.length === 4 && l.some(i => i.name === 'Splat') && l.some(i => i.name === 'Coin'), 'and the new sound does not replace it', l.map(i => i.name).join(', '));
  await t.room('Library'); await page.click('tbody tr'); await sleep(200); await t.shot('library');
};
