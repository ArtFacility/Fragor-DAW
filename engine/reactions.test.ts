import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { REACTIONS } from './reactions.ts';

test('the page and the server know the same reactions, and each has a picture', () => {
  const go = readFileSync(new URL('../server/live.go', import.meta.url), 'utf8'), list = /reactions\s*=\s*\[\]string\{([^}]*)\}/.exec(go)![1]!, web = readFileSync(new URL('../web/src/reactions.tsx', import.meta.url), 'utf8');
  assert.deepEqual([...list.matchAll(/"([^"]+)"/g)].map(m => m[1]), REACTIONS.map(r => r[0]));
  for (const [e, name] of REACTIONS) { assert.ok(web.includes(`'${e}': `), `${name} has no picture`); assert.ok(Buffer.byteLength(e) <= 16); }
  for (const old of ['👍', '❤️', '🔥', '😂', '😮', '👀', '🎉', '🎵', '🤔', '👎', '💤', '✨']) assert.ok(REACTIONS.some(r => r[0] === old), `${old} is in songs from before`);
});
