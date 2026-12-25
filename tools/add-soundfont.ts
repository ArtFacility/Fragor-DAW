// Puts every instrument of a SoundFont into a Fragor library. Run it once per SoundFont:
//   node tools/add-soundfont.ts <file.sf2> <font name> [server address]     without an address it only checks them
import { readFileSync } from 'node:fs';
import { render } from '../engine/render.ts';
import { packMulti, SoundFont, unpackMulti } from '../engine/sf2.ts';
import { channel, inst, newSong, pattern } from '../engine/song.ts';

const GROUPS = ['piano', 'chromatic percussion', 'organ', 'guitar', 'bass', 'strings', 'ensemble', 'brass', 'reed', 'pipe', 'synth lead', 'synth pad', 'synth effects', 'world', 'percussive', 'sound effects'];
const [file, font, base] = process.argv.slice(2); if (!file || !font) { console.log('usage: node tools/add-soundfont.ts <file.sf2> <font name> [http://127.0.0.1:8105]'); process.exit(1); }
const b = readFileSync(file), sf = new SoundFont(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer); let total = 0, bad = 0, n = 0, max = 0;
const call = async (method: string, path: string, body: BodyInit) => { const r = await fetch(`${base}/api/${path}`, { method, body }); if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`); return r.json(); };
const have = base ? new Set(((await (await fetch(base + '/api/library')).json()).items as { deleted?: string; data?: { font?: string; bank: number; prog: number } }[]).filter(i => !i.deleted && i.data?.font === font).map(i => `${i.data!.bank}/${i.data!.prog}`)) : new Set<string>();
for (const [i, p] of sf.presets.entries()) {
  if (p.bank === 120 && sf.presets.some(q => q.bank === 128 && q.prog === p.prog)) continue; // the same kits again, for another standard
  const m = sf.unpack(i), drum = p.bank === 128 || p.bank === 120; if (!m.zones.length) { console.log(`empty    ${p.name}`); continue; } const f = packMulti(m); total += f.length; max = Math.max(max, f.length); const back = unpackMulti(f.slice().buffer);
  const s = newSong('t'); s.master.fx = []; const mid = m.zones[m.zones.length >> 1]!, k = drum ? 38 : Math.max(mid.kl, Math.min(mid.kh, 60)); s.channels = [channel('a', inst('multi', {}, '', 'x'), '#fff', 0.8, 'a')]; s.patterns = [pattern('p', '#fff', 16, { a: [{ t: 0, d: 8, k, v: 0.8 }] }, 'p')]; s.tracks[0]!.clips = [{ id: 'c', p: 'p', t: 0, l: 16, o: 0 }];
  const r = render(s, { samples: new Map(), multis: new Map([['x', back]]) }, { mode: { kind: 'range', from: 0, to: 16 }, tail: 0 }); let pk = 0; for (const x of r.l) pk = Number.isFinite(x) ? Math.max(pk, Math.abs(x)) : NaN; if (!(pk > 0.002 && pk < 4)) { bad++; console.log(`check    ${p.bank}:${p.prog} ${p.name} plays at ${pk.toFixed(4)}`); }
  if (!base || have.has(`${p.bank}/${p.prog}`)) continue; const it = await call('POST', 'items', JSON.stringify({ kind: 'inst', name: p.name, tags: [drum ? 'drum kits' : GROUPS[p.prog >> 3]!], data: { font, bank: drum ? 128 : p.bank, prog: p.prog } }));
  for (let o = 0; o < f.length; o += 8 << 20) await call('PUT', `items/${it.id}/files/instrument.frgi?key=${it.id}&offset=${o}&total=${f.length}`, f.slice(o, o + (8 << 20)) as BodyInit); n++;
}
console.log(`${sf.presets.length} instruments, ${(total / 1e6).toFixed(0)} MB, largest ${(max / 1e6).toFixed(1)} MB, ${bad} to check${base ? `, ${n} added` : ''}`);
