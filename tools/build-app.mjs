// Builds the one-file Fragor for Windows and Linux: the pages first, then the program with the pages inside.
//   npm run app            both, into build/bin/
//   npm run app -- --here  only for this computer
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)), web = join(root, 'server/web'), helper = join(root, 'server/helper'), out = join(root, 'build/bin'), run = (cmd, args, o = {}) => execFileSync(cmd, args, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'], ...o });
if (!process.argv.includes('--no-pages')) run(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', 'web', '--logLevel', 'warn']);
for (const f of readdirSync(web)) if (f !== 'placeholder.html') rmSync(join(web, f), { recursive: true });
cpSync(join(root, 'build/web'), web, { recursive: true }); mkdirSync(out, { recursive: true });
let version = 'dev'; try { version = execFileSync('git', ['describe', '--tags', '--always', '--dirty'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* not from git */ }
const here = process.argv.includes('--here'), all = [['windows', 'amd64', 'fragor.exe'], ['linux', 'amd64', 'fragor-linux-amd64'], ['linux', 'arm64', 'fragor-linux-arm64']].filter(([os, arch]) => !here || (os === (process.platform === 'win32' ? 'windows' : 'linux') && arch === (process.arch === 'arm64' ? 'arm64' : 'amd64')));
try {
  for (const [os, arch, name] of all) { const env = { ...process.env, CGO_ENABLED: '0', GOOS: os, GOARCH: arch }; if (os !== 'windows') run('go', ['build', '-trimpath', '-ldflags=-s -w', '-o', join(helper, 'plughost'), './plughost'], { cwd: join(root, 'server'), env }); run('go', ['build', '-trimpath', `-ldflags=-s -w -X main.version=${version}${os === 'windows' ? ' -H windowsgui' : ''}`, '-o', join(out, name), '.'], { cwd: join(root, 'server'), env }); console.log(`${name}  ${(statSync(join(out, name)).size / 1e6).toFixed(1)} MB  ${version}`); }
} finally { rmSync(join(helper, 'plughost'), { force: true }); for (const f of readdirSync(web)) if (f !== 'placeholder.html') rmSync(join(web, f), { recursive: true }); } // the pages are build output, not source
