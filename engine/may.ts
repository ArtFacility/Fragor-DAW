// Who may do what in a session, asked before an edit so that Fragor can say why not. The server asks the same
// questions again (server/roles.go), and its answer counts. engine/fixtures/roles.json keeps the two alike.
import type { Step } from './ops.ts';
import type { Song } from './types.ts';

export type Role = 'host' | 'editor' | 'listener';
export interface May { notes: boolean; arrange: boolean; instruments: boolean; mixer: boolean; automation: boolean }
export const SWITCHES: [keyof May, string, string][] = [['notes', 'Notes and patterns', 'notes and patterns'], ['arrange', 'Arrangement: clips, sections, tempo', 'the arrangement'], ['instruments', 'Instruments', 'instruments'], ['mixer', 'Mixer and effects', 'the mixer and effects'], ['automation', 'Automation', 'automation']];
const not = (k: keyof May) => `The host has not allowed changes to ${SWITCHES.find(s => s[0] === k)![2]}.`;

/** Why this change is not allowed, or '' if it is. */
export function refusal(role: Role, name: string, may: May, song: Song, steps: Step[]): string {
  if (role === 'host') return ''; const resized = new Set(steps.flatMap(o => (o[0] === 'set' && /^patterns\/[^/]+\/len$/.test(o[1]) ? [o[1].split('/')[1]!] : [])));
  for (const o of steps) { const why = one(role, name, may, song, o, resized); if (why) return why; } return '';
}
function one(role: Role, name: string, may: May, song: Song, o: Step, resized: Set<string>): string {
  const p = o[1].split('/'), last = p.at(-1)!;
  if (p[0] === 'marks') { const m = o[0] === 'ins' ? (o[2] as unknown as { by: string }) : song.marks?.find(x => x.id === p[1]); return !m && p.length === 2 ? '' : m?.by === name ? '' : 'Only your own pins.'; }
  if (role !== 'editor') return "Listeners can't change the song.";
  switch (p[0]) {
    case 'name': case 'project': return 'Only the host may change that.';
    case 'patterns': return may.notes ? '' : not('notes');
    case 'autos': return may.automation ? '' : not('automation');
    case 'channels': { const level = p.length === 3 && ['vol', 'pan', 'mute', 'solo'].includes(last), chain = p[2] === 'fx'; return (level && !may.mixer) || (chain && !may.mixer && !may.instruments) ? not('mixer') : !level && !chain && !may.instruments ? not('instruments') : ''; }
    case 'sends': case 'master': return may.mixer ? '' : not('mixer');
    case 'tracks': {
      if (p.length > 2 && !['clips', 'name', 'color'].includes(p[2]!)) return may.mixer ? '' : not('mixer'); if (may.arrange) return '';
      if (o[0] === 'set' && p.length === 5 && p[2] === 'clips' && (last === 'l' || last === 'o') && may.notes) { const c = song.tracks.find(t => t.id === p[1])?.clips.find(c => c.id === p[3]); if (c && resized.has(c.p)) return ''; } // clips follow the length of their pattern
      return not('arrange');
    }
    default: return may.arrange ? '' : not('arrange');
  }
}
/** The library sounds that these steps bring into the song. */
export function soundsIn(steps: Step[]): string[] {
  const out: string[] = [], add = (v: unknown) => { if (typeof v === 'string' && v) out.push(v); };
  for (const o of steps) { const v = o[2] as any; if (o[1].endsWith('/inst/sample')) add(v); else if (o[1].endsWith('/inst')) add(v?.sample); else if (o[1] === 'channels' && o[0] === 'ins') add(v?.inst?.sample); else if (o[1].split('/')[0] === 'pads') { if (Array.isArray(v)) v.forEach(add); else add(v); } }
  return out;
}
