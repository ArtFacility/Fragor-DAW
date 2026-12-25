// A song as one file, sounds included: to send it to somebody, to keep it, or to take it home from a session.
// "FRAGOR1\n", the length of the list (4 bytes, big-endian), the list as JSON, then the sound files one after the other.
import { migrate } from '../../engine/song.ts';
import type { Song } from '../../engine/types.ts';
import { api, fileSafe, type Item, type Kind } from './api.ts';
import { fetchFile, mainFile } from './audio.ts';
import { createSong, doc, itemOf, lib, putItem, toast, ui } from './store.ts';
import { download } from './ui.tsx';

interface Entry { id: string; kind: Kind; name: string; data?: Record<string, unknown>; file: string; size: number; sum: string }
interface List { song: Song; sounds: Entry[] }
const MARK = new TextEncoder().encode('FRAGOR1\n');
export const soundsOf = (s: Song) => [...new Set([...s.channels.map(c => c.inst.sample), ...(s.pads ?? [])])].map(id => (id ? itemOf(id) : undefined)).filter((i): i is Item => !!i);
/** The song with the ids of its sounds replaced. */
export const withSounds = (s: Song, ids: Map<string, string>): Song => { let t = JSON.stringify(s); for (const [a, b] of ids) t = t.replaceAll(`"${a}"`, `"${b}"`); return JSON.parse(t); };

export async function packSong(song: Song): Promise<Blob> {
  const sounds: Entry[] = [], parts: BlobPart[] = [];
  for (const i of soundsOf(song)) { const f = mainFile(i); if (!f) continue; const b = await fetchFile(i, f); sounds.push({ id: i.id, kind: i.kind, name: i.name, ...(i.data ? { data: i.data } : {}), file: f.name, size: b.byteLength, sum: f.sum }); parts.push(b); }
  const list = new TextEncoder().encode(JSON.stringify({ song, sounds } satisfies List)), n = new DataView(new ArrayBuffer(4)); n.setUint32(0, list.length); return new Blob([MARK, n.buffer, list, ...parts]);
}
export async function saveSongFile() { const s = doc.v.song; download(await packSong(s), fileSafe(s.name) + '.fragor'); toast(`"${s.name}" is saved as a file, with its sounds.`); }

/** Reads such a file. Sounds that the library has already are not added again. */
export async function openSongFile(f: Blob) {
  const b = await f.arrayBuffer(), u = new Uint8Array(b), no = () => new Error('This is not a song file from Fragor.'); if (u.length < 12 || MARK.some((x, i) => u[i] !== x)) throw no();
  const n = new DataView(b).getUint32(8); let list: List, at = 12 + n; if (at > u.length) throw new Error('This file is not complete.'); try { list = JSON.parse(new TextDecoder().decode(u.subarray(12, at))); list.song = migrate(list.song); } catch { throw no(); }
  if (!Array.isArray(list.sounds) || !list.song.channels.length || !list.song.patterns.length || !list.song.tracks.length) throw no(); if (at + list.sounds.reduce((a, s) => a + s.size, 0) > u.length) throw new Error('This file is not complete.');
  const project = ui.v.project ?? list.song.project, ids = new Map<string, string>();
  for (const s of list.sounds) {
    const data = u.slice(at, at + s.size); at += s.size; if (!/^[a-f0-9]{16}$/.test(s.id) || !['sample', 'sound', 'inst'].includes(s.kind)) throw no();
    const sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map(x => x.toString(16).padStart(2, '0')).join(''), have = lib.v.items.find(i => !i.deleted && i.kind === s.kind && i.files.some(x => x.sum === sum)); if (have) { ids.set(s.id, have.id); continue; }
    const c = await api.create({ kind: s.kind, name: String(s.name), project, tags: ['from a file'], data: s.data }); putItem(await api.upload(c.id, s.file, data)); ids.set(s.id, c.id);
  }
  const song = withSounds(list.song, ids); song.project = project; await createSong(song); toast(`"${song.name}" is in your library.`);
}
