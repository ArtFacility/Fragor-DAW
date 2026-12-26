// Drives the built app in a windowless Chrome. Each suite has its own throw-away browser profile, server and library.
//   npm run build && npm run e2e [-- suite...]     screenshots: SHOTS=<folder>
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const root = resolve(import.meta.dirname, '../..'), tmp = mkdtempSync(join(tmpdir(), 'fragor-e2e-')), shots = process.env.SHOTS ?? join(tmp, 'shots'), win = process.platform === 'win32';
mkdirSync(shots, { recursive: true });
const exe = join(tmp, win ? 'fragor.exe' : 'fragor'); execFileSync('go', ['build', '-o', exe, '.'], { cwd: join(root, 'server'), stdio: 'inherit' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 8000) => { const t = Date.now(); for (;;) { const v = await Promise.resolve().then(f).catch(() => false); if (v) return v; if (Date.now() - t > ms) return false; await sleep(60); } };
let failed = 0, passed = 0;

async function suite(name, port) {
  const dir = join(tmp, name), out = [], base = `http://127.0.0.1:${port}/`, errors = []; mkdirSync(dir, { recursive: true }); if (process.env.DATA) cpSync(process.env.DATA, join(dir, 'data'), { recursive: true }); let server, bad = 0;
  const start = () => { server = spawn(exe, ['-addr', `127.0.0.1:${port}`, '-data', join(dir, 'data'), '-web', join(root, 'build/web')], { stdio: 'ignore' }); return until(async () => (await fetch(base + 'api/library')).ok); };
  const ok = (c, what, extra = '') => { out.push(`${c ? 'ok  ' : 'FAIL'} ${what}${c || extra === '' ? '' : '  -> ' + extra}`); if (c) passed++; else { failed++; bad++; } return c; };
  await start(); const mod = await import(`./${name}.mjs`);
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? (win ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome'), headless: true, userDataDir: join(dir, 'profile'), args: ['--autoplay-policy=user-gesture-required', '--mute-audio', ...(mod.flags?.(dir) ?? [])], defaultViewport: { width: 1600, height: 950 } });
  const watch = async page => { page.on('pageerror', e => errors.push('page: ' + e.message)); page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    await page.evaluateOnNewDocument(() => { if (location.protocol === 'http:' && !localStorage.getItem('fragor')) localStorage.setItem('fragor', '{"sound":true}'); }); // most suites turn its knobs; simple.mjs checks that it starts folded
    return page; };
  /** What a person can do with a page. */
  const hands = page => { const t = {
    page,
    open: async (p = page, at = base) => { await p.goto(at, { waitUntil: 'networkidle0' }); await p.waitForSelector('nav'); },
    text: (sel = 'body') => page.$eval(sel, e => e.innerText),
    /** Clicks the visible button (or sel) with this label or text. */
    click: async (label, sel = 'button', opt = {}) => { const h = await until(async () => (await page.evaluateHandle((n, s) => [...document.querySelectorAll(s)].find(b => (b.getAttribute('aria-label') === n || b.innerText.trim() === n || b.innerText.trim().split('\n')[0] === n) && b.offsetParent !== null) ?? null, label, sel)).asElement(), 4000); if (!h) throw new Error(`no ${sel} called "${label}"`); await h.click(opt); await h.dispose(); await sleep(30); },
    key: async (k, ...mods) => { for (const m of mods) await page.keyboard.down(m); await page.keyboard.press(k); for (const m of mods.reverse()) await page.keyboard.up(m); await sleep(40); },
    drag: async (x, y, x2, y2, opt = {}) => { await page.mouse.move(x, y); await page.mouse.down(opt); await page.mouse.move((x + x2) / 2, (y + y2) / 2, { steps: 3 }); await page.mouse.move(x2, y2, { steps: 3 }); await page.mouse.up(opt); await sleep(40); },
    box: async s => { const h = await page.waitForSelector(s, { timeout: 4000 }), b = await h.boundingBox(); await h.dispose(); return b; },
    count: s => page.evaluate(s => document.querySelectorAll(s).length, s),
    /** Steps since the start, from the top bar. */
    pos: async () => { const [a, b, c] = (await page.$eval('header .mono', e => e.textContent)).split('.').map(Number); return (a - 1) * 16 + (b - 1) * 4 + c - 1; },
    playing: () => page.evaluate(() => !!document.querySelector('header [aria-label="Stop"]')),
    room: async n => { await t.click(n, 'nav button'); await sleep(120); },
    /** Unfolds shelves of the browser panel: those named, or all. */
    shelves: async (...names) => { await page.evaluate(l => { for (const b of document.querySelectorAll('.side .shelfhead[aria-expanded=false]')) if (!l.length || l.includes(b.closest('section').getAttribute('aria-label'))) b.click(); }, names); await sleep(60); },
    dnd: async (from, to, sel = '.shelf') => { if (sel === '.shelf' && !await page.evaluate((f, s) => [...document.querySelectorAll(s)].some(e => e.innerText.trim().split('\n')[0] === f), from, sel)) await t.shelves(); return page.evaluate((f, t, s) => { const a = [...document.querySelectorAll(s)].find(e => e.innerText.trim().split('\n')[0] === f), b = document.querySelector(t), d = new DataTransfer(), r = b.getBoundingClientRect(), o = { bubbles: true, cancelable: true, dataTransfer: d, clientX: r.x + 5, clientY: r.y + 5 }; a.dispatchEvent(new DragEvent('dragstart', o)); b.dispatchEvent(new DragEvent('dragover', o)); b.dispatchEvent(new DragEvent('drop', o)); a.dispatchEvent(new DragEvent('dragend', o)); }, from, to, sel); },
    /** Saves now and returns the open song as the server has it. */
    song: async () => { await sleep(60); await t.key('s', 'Control'); await until(() => page.$eval('header .save', e => /^Saved/.test(e.getAttribute('aria-label')))); const id = await page.evaluate(() => JSON.parse(localStorage.getItem('fragor')).songId); return (await (await fetch(base + 'api/items/' + id)).json()).doc; },
    /** Opens a song made in code. */
    load: async s => { const r = await (await fetch(base + 'api/items', { method: 'POST', body: JSON.stringify({ kind: 'song', name: s.name, doc: s }) })).json(); await page.evaluate(id => { const v = JSON.parse(localStorage.getItem('fragor') ?? '{}'); v.songId = id; localStorage.setItem('fragor', JSON.stringify(v)); }, r.id); await page.reload({ waitUntil: 'networkidle0' }); await until(async () => (await t.text('header')).includes(s.name)); return r.id; },
    /** The piano roll: x of a step and y of a key (or of a drum channel's place), as drawn. */
    roll: async () => { const b = await t.box('canvas.roll'), v = await page.$eval('canvas.roll', e => ({ ...e.dataset })); return { ...b, X: s => b.x + +v.keys + (s - +v.x) * +v.zx, Y: k => b.y + +v.ruler + (v.rows.split(',').map(Number).indexOf(k) - +v.top + 0.5) * +v.zy, z: +v.zx, rows: v.rows.split(',').map(Number) }; },
    shot: n => page.screenshot({ path: join(shots, n + '.png') }),
  }; return t; };
  const page = await watch(await browser.newPage()), t = Object.assign(hands(page), {
    browser, base, dir, root, shots, sleep, until, ok, start, exe, kill: () => server.kill(), log: x => out.push('     ' + x),
    api: async (p, o) => (await fetch(base + p, o)).json(),
    /** Somebody else, with a browser memory of their own. */
    another: async (at = base) => { const c = await browser.createBrowserContext(), p = await watch(await c.newPage()); await p.setViewport({ width: 1600, height: 950 }); const h = hands(p); h.leave = () => c.close(); if (at) await h.open(p, at); return h; },
  });
  try { await t.open(); await mod.default(t); }
  catch (e) { failed++; bad++; out.push('FAIL ' + e.stack.split('\n').slice(0, 4).join('\n       ')); await t.shot('error-' + name).catch(() => {}); out.push('     on screen: ' + (await t.text().catch(() => '')).slice(0, 200).replace(/\n/g, ' | ')); }
  const real = errors.filter(e => !(t.expect ?? /^$/).test(e)); ok(!real.length, 'no errors in the console', real.slice(0, 5).join('\n     '));
  await browser.close().catch(() => {}); server.kill(); console.log(`\n${name}${bad ? `: ${bad} failed` : ''}\n  ` + (process.env.QUIET ? out.filter(l => !l.startsWith('ok')) : out).join('\n  '));
}
const all = readdirSync(import.meta.dirname).filter(f => f.endsWith('.mjs') && f !== 'run.mjs').map(f => f.slice(0, -4)), names = process.argv.slice(2).length ? process.argv.slice(2) : all, ALONE = ['plugins', 'heavy', 'soak'], queue = names.filter(n => !ALONE.includes(n)); let port = 8195;
const lane = async () => { for (let n; (n = queue.shift());) await suite(n, port++); }; await Promise.all(Array.from({ length: +(process.env.LANES ?? Math.max(2, Math.min(4, availableParallelism() >> 2))) }, lane)); // more at once would starve the audio and the timing
for (const n of ALONE) if (names.includes(n)) await suite(n, port++); // alone, because they measure speed and memory
await sleep(300); try { if (!failed) rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); else console.log('kept: ' + tmp); } catch { console.log('left behind: ' + tmp); }
console.log(failed ? `\n${failed} failed, ${passed} passed` : `\nall ${passed} browser checks passed`); process.exit(failed ? 1 : 0);
