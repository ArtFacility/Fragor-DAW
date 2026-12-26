// The agents' way into Fragor: list and fetch finished sounds and music, and ask for new ones. See `fragor help`.
// It talks to the Fragor app on this computer, to another address in FRAGOR_URL, or to port 8105 of a server through `ssh FRAGOR_HOST`.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

const HELP = `fragor list [--project P] [--tag T] [--kind sound|music] [--json] [words]
fragor pull <project/name or id> <folder> [--wav] [--stems] [--cue] [--force]
fragor pack <project> <file.zip or folder> [--wav] [--force]
fragor request --project P [--kind sound|music|ambience|voice|other] [--priority low|normal|high] [--max SECONDS] [--variations N] [--note "..."] "<what>"
fragor requests [--project P] [--json]

pull    fetches every variation as OGG (--wav for WAV). It never replaces a different file without --force.
pack    fetches everything finished in one project as a ZIP, with pack.json: files, lengths, loops, tempo.
--stems also fetches the separate tracks of a song.
--cue   also writes a starting sound description for your game, sounds/<name>.json, from the template in FRAGOR_CUE.
Requests wait on Fragor's to-do list until the user ticks them off. Agents cannot change or delete anything there.`;
const args = process.argv.slice(2), cmd = args.shift(), opt = {}, rest = [], flags = ['json', 'wav', 'stems', 'cue', 'force'], valued = ['project', 'tag', 'kind', 'max', 'variations', 'priority', 'note', 'from'];
const die = m => { console.error('fragor: ' + m); process.exit(1); };
while (args.length) { const a = args.shift(); if (!a.startsWith('--')) { rest.push(a); continue; } const [k, v] = a.slice(2).split(/=(.*)/s); if (flags.includes(k)) opt[k] = true; else if (valued.includes(k)) { opt[k] = v ?? args.shift(); if (opt[k] === undefined) die(`--${k} needs a value`); } else die(`unknown option --${k}`); }
const near = (() => { try { return JSON.parse(readFileSync(new URL('labs/agents.json', import.meta.url), 'utf8')); } catch { return {}; } })(), host = process.env.FRAGOR_HOST ?? near.host, local = process.env.FRAGOR_URL ?? (!host ? 'http://127.0.0.1:8106' : hostname() === near.itself ? 'http://127.0.0.1:8105' : ''), enc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16));
function call(path, body) {
  const url = (local || 'http://127.0.0.1:8105') + '/agent/' + path, curl = ['curl', '-sS', '--fail-with-body', '--max-time', '120', ...(body ? ['--data-binary', '@-'] : []), url], [exe, ...a] = local ? curl : ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', host, curl.map(x => `'${x}'`).join(' ')];
  const r = spawnSync(exe, a, { input: body ? JSON.stringify(body) : '', maxBuffer: 700 << 20 }); if (r.error) die(r.error.message);
  if (r.status) { let m = r.stdout.toString(); try { m = JSON.parse(m).error; } catch { /* not from Fragor */ } die(m || r.stderr.toString().trim() || 'the server did not answer'); } return r.stdout;
}
const json = (p, b) => JSON.parse(call(p, b).toString()), slug = s => s.normalize('NFKD').replace(/[^A-Za-z0-9 _-]/g, '').trim().toLowerCase().replace(/[\s-]+/g, '_'), query = o => { const q = Object.entries(o).filter(([, v]) => v).map(([k, v]) => `${k}=${enc(v)}`).join('&'); return q ? '?' + q : ''; };
const plain = s => String(s).replace(/[\x00-\x1f\x7f-\x9f]/g, ' '), secs = i => (i.data?.seconds ? i.data.seconds.toFixed(i.data.seconds < 10 ? 2 : 0) + ' s' : '');

if (cmd === 'list') {
  const l = json('list' + query({ project: opt.project, tag: opt.tag, kind: opt.kind, q: rest.join(' ') })); if (opt.json) console.log(JSON.stringify(l, null, 1));
  else if (!l.length) console.log('Nothing finished matches. Ask for it with: fragor request'); else for (const i of l) console.log([plain((i.project ? i.project + '/' : '') + i.name), i.kind, secs(i), i.files.filter(f => f.name.endsWith('.ogg') || !i.files.some(x => x.name === f.name.replace(/\.\w+$/, '.ogg'))).length + ' files', plain(i.tags.join(', ')), i.id].join('\t'));
} else if (cmd === 'pull') {
  if (rest.length !== 2) die('pull needs a name and a folder\n\n' + HELP); const [what, dir] = rest, all = json('list'), key = slug(what.split('/').pop()), proj = what.includes('/') ? slug(what.split('/').slice(0, -1).join('/')) : null, hits = all.filter(i => i.id === what || (slug(i.name) === key && (proj === null || slug(i.project) === proj)));
  if (!hits.length) die(`nothing finished is called "${what}". See: fragor list`); if (hits.length > 1) die(`"${what}" matches ${hits.length}; use an id:\n` + hits.map(i => `  ${i.id}  ${plain(i.project)}/${plain(i.name)}  ${i.kind}`).join('\n'));
  const it = hits[0], has = e => it.files.filter(f => f.name.toLowerCase().endsWith(e)); let files = has(opt.wav ? '.wav' : '.ogg'); if (!files.length) { if (opt.wav) die('this has no WAV'); files = it.files.filter(f => /\.(wav|mp3)$/i.test(f.name)); } if (!opt.stems) files = files.filter(f => !f.name.includes('_stem_'));
  let kept = 0; mkdirSync(dir, { recursive: true }); const done = [];
  for (const f of files) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._ -]*$/.test(f.name)) die('unsafe file name from the server'); const to = join(dir, f.name); done.push(f.name.replace(/\.\w+$/, ''));
    if (existsSync(to)) { const same = createHash('sha256').update(readFileSync(to)).digest('hex') === f.sum; if (same) { console.log(`same     ${to}`); continue; } if (!opt.force) { console.log(`differs  ${to}  (kept; --force replaces it)`); kept++; continue; } }
    const b = call(`file/${it.id}/${enc(f.name)}`); if (createHash('sha256').update(b).digest('hex') !== f.sum) die(`${f.name} arrived damaged; try again`); writeFileSync(to, b); console.log(`wrote    ${to}`);
  }
  if (opt.cue) {
    const template = process.env.FRAGOR_CUE ? JSON.parse(readFileSync(process.env.FRAGOR_CUE, 'utf8')) : near.cue; if (!template) die('--cue needs a template: a JSON file named in FRAGOR_CUE. id, note and clips are filled in');
    // audio/sfx and audio/music sit beside audio/sounds.
    const base = basename(resolve(dir)) === 'sounds' ? resolve(dir) : join(dirname(resolve(dir)), 'sounds'), id = slug(it.name), to = join(base, id + '.json'); if (existsSync(to)) console.log(`exists   ${to}  (left alone)`);
    else { mkdirSync(base, { recursive: true }); const cue = { ...template, id, note: plain(it.name) + ' (made in Fragor)', clips: done.map(slug) }; writeFileSync(to, JSON.stringify(cue, null, '\t').replace(/\[\s+([^\]]*?)\s+\]/g, (_, x) => '[' + x.replace(/\s*\n\s*/g, ' ') + ']') + '\n'); console.log(`wrote    ${to}  (a starting point: set its loudness, distance and priority)`); }
  }
  if (kept) process.exitCode = 2;
} else if (cmd === 'pack') {
  if (rest.length !== 2) die('pack needs a project and a file or folder\n\n' + HELP); const [project, out] = rest, q = query({ project, wav: opt.wav ? '1' : '' }), l = json('pack' + q + '&list=1'), n = l.items.reduce((a, i) => a + i.files.length, 0); if (!n) die(`"${project}" has nothing finished yet. See: fragor list`);
  const to = /\.zip$/i.test(out) ? out : join(out, slug(project) + '_sounds.zip'); if (existsSync(to) && !opt.force) die(`${to} is already there; --force replaces it`); mkdirSync(dirname(resolve(to)), { recursive: true }); const b = call('pack' + q); if (b.readUInt32LE(0) !== 0x04034b50) die('the pack arrived damaged; try again'); writeFileSync(to, b);
  console.log(`wrote    ${to}  (${n} files, ${(b.length / 1048576).toFixed(1)} MB)`); for (const i of l.items) console.log(`  ${plain(i.name)}: ${i.files.map(f => f.path + (f.loop ? ' (loop)' : '')).join(', ')}`);
} else if (cmd === 'request') {
  if (!opt.project || !rest.length) die('request needs --project and a description\n\n' + HELP); for (const k of ['max', 'variations']) if (opt[k] !== undefined && !(+opt[k] > 0)) die(`--${k} needs a number above 0`); const KINDS = ['sound', 'music', 'ambience', 'voice', 'other'], PRIO = { low: -1, normal: 0, high: 1 }; if (opt.kind && !KINDS.includes(opt.kind)) die('--kind is one of ' + KINDS.join(', ')); if (opt.priority && !(opt.priority in PRIO)) die('--priority is low, normal or high');
  const r = json('request', { project: opt.project, name: rest.join(' '), kind: opt.kind ?? 'sound', priority: PRIO[opt.priority ?? 'normal'], note: opt.note ?? '', max: +(opt.max ?? 0), variations: Math.round(+(opt.variations ?? 0)), from: opt.from ?? basename(process.cwd()) }); console.log(`${r.id}  on the user's to-do list in Fragor. Check with: fragor requests`);
} else if (cmd === 'requests') {
  const l = json('requests' + query({ project: opt.project })); if (opt.json) console.log(JSON.stringify(l, null, 1)); else if (!l.length) console.log('No requests.'); else { const items = json('list'); for (const r of l) { const i = items.find(x => x.id === r.item); console.log([r.status, plain(r.project), plain(r.name), i ? `fragor pull ${i.id}` : r.song ? `the song "${plain(r.song)}" has no exported file yet` : '', plain(r.reply ?? '')].filter(Boolean).join('\t')); } }
} else { console.log(HELP); if (cmd && cmd !== 'help') process.exit(1); }
