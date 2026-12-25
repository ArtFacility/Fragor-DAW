// Writes THIRD_PARTY.md: what is built into Fragor and its program files, with the full licences. The same text goes
// into the app as licences.txt.   node tools/licences.mjs   (again after changing a dependency)
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)), go = v => execFileSync('go', ['env', v], { encoding: 'utf8' }).trim(), text = f => readFileSync(f, 'utf8').replace(/\r/g, '').trim(), npm = n => { const d = join(root, 'node_modules', n), p = JSON.parse(readFileSync(join(d, 'package.json'), 'utf8')); return { name: n, version: p.version, spdx: p.license, body: text(join(d, 'LICENSE')) }; };
const xiph = `Copyright (c) 2002-2020 Xiph.org Foundation

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions
are met:

- Redistributions of source code must retain the above copyright
notice, this list of conditions and the following disclaimer.

- Redistributions in binary form must reproduce the above copyright
notice, this list of conditions and the following disclaimer in the
documentation and/or other materials provided with the distribution.

- Neither the name of the Xiph.org Foundation nor the names of its
contributors may be used to endorse or promote products derived from
this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
\`\`AS IS'' AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE FOUNDATION
OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;
const clap = `MIT License

Copyright (c) 2021 Alexandre BIQUE

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;
const vst3 = clap.replace(/Copyright .*/, 'Copyright (c) 2026, Steinberg Media Technologies GmbH');
const mod = /coder\/websocket (v\S+)/.exec(readFileSync(join(root, 'server/go.mod'), 'utf8'))[1], pure = /ebitengine\/purego (v\S+)/.exec(readFileSync(join(root, 'server/go.mod'), 'utf8'))[1], parts = [
  ...['react', 'react-dom', 'scheduler', 'immer', 'wasm-media-encoders'].map(n => ({ ...npm(n), what: { 'wasm-media-encoders': 'the OGG Vorbis encoder. Its MP3 half (LAME, LGPL) is not used and not shipped', scheduler: 'part of React' }[n] ?? 'the interface' })),
  { name: 'libvorbis and libogg', version: 'inside wasm-media-encoders', spdx: 'BSD-3-Clause', what: 'the OGG Vorbis encoder', body: xiph },
  ...['@fontsource-variable/inter', '@fontsource-variable/jetbrains-mono'].map(n => ({ ...npm(n), what: 'a typeface' })),
  { name: 'github.com/coder/websocket', version: mod, spdx: 'ISC', what: 'WebSockets in the server', body: text(join(go('GOMODCACHE'), `github.com/coder/websocket@${mod}`, 'LICENSE.txt')) },
  { name: 'purego', version: pure, spdx: 'Apache-2.0', what: 'opening plugins, in the program files for Linux', body: text(join(go('GOMODCACHE'), 'github.com/ebitengine', 'purego@' + pure, 'LICENSE')) },
  { name: 'CLAP', version: '1.2', spdx: 'MIT', what: 'the plugin format; its structures are written out again in Go', body: clap },
  { name: 'VST 3 interfaces', version: '3.8', spdx: 'MIT', what: 'the plugin format; its interfaces are written out again in Go. VST is a trademark of Steinberg Media Technologies GmbH', body: vst3 },
  { name: 'Go', version: 'the version it is built with', spdx: 'BSD-3-Clause', what: 'the runtime and standard library in the program files', body: text(join(go('GOROOT'), 'LICENSE')) },
];
export const render = () => `# Work of others in Fragor

Fragor itself is under the Apache License 2.0 (\`LICENSE\`). Everything below is built into the app, and may be used, changed and passed on, also
commercially, as long as these notices stay with it.

| What | Version | Licence | For |
|---|---|---|---|
${parts.map(p => `| ${p.name} | ${p.version} | ${p.spdx} | ${p.what} |`).join('\n')}

**Sounds.** Every ready-made instrument, effect and example song is made by Fragor's own code; no recordings are shipped. Music and sound effects you
make with them are yours. SoundFonts and samples that you add yourself keep the licence they came with, also when you send a song file or
host a session: the sounds of the song go to everybody in it. The same goes for instruments recorded from a plugin: music made with one is normally
fine to sell, but some makers don't allow passing the recorded instrument itself on.

**Only for building and testing**, not shipped: TypeScript and puppeteer-core (Apache-2.0), Vite and its React plug-in (MIT), and the type definitions (MIT).

${parts.map(p => `## ${p.name}\n\n\`\`\`text\n${p.body}\n\`\`\``).join('\n\n')}
`;
if (process.argv[1] === fileURLToPath(import.meta.url)) { const t = render(); writeFileSync(join(root, 'THIRD_PARTY.md'), t); mkdirSync(join(root, 'web/public'), { recursive: true }); writeFileSync(join(root, 'web/public/licences.txt'), t); console.log(`THIRD_PARTY.md: ${parts.length} parts`); }
