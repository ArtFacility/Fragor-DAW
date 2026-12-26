// One-line tips in empty places, each dismissed for good, and the sheet of shortcuts.
import type { ReactNode } from 'react';
import { lib, setPref, ui } from './store.ts';
import { Dialog, I, Icon } from './ui.tsx';

export function Tip({ id, children }: { id: string; children: ReactNode }) {
  const gone = lib.use(l => !l.ready || (l.prefs.tips ?? []).includes(id)); if (gone) return null;
  return <p className="advice"><span className="grow">{children}</span><button className="x" aria-label="Don't show this tip again" data-tip="Don't show this again" onClick={() => setPref('tips', [...(lib.v.prefs.tips ?? []), id])}><Icon p={I.x!} s={10} /></button></p>;
}
const SHEET: [string, [string, string][]][] = [
  ['Everywhere', [['Space', 'Play or stop'], ['Shift+Space', 'Play the whole song'], ['Home', 'Back to the beginning'], ['← →', 'A beat back or on, with Shift a bar'], ['Alt+1 to 5', 'Patterns, Playlist, Instruments, Effects, Library'], ['Ctrl+Z, Ctrl+Y', 'Undo, redo'], ['Ctrl+S', 'Save now (it also saves by itself)'], ['Shift+F', 'Fill the window with the piano roll or playlist'], ['T', 'Tap the tempo'], ['?', 'This sheet']]],
  ['Playing by hand', [['R', 'Record into the pattern, Space stops. Shift+R while the letter keys play'], ['Z to M, Q to U', 'Two octaves of keys, when they are switched on'], ['↑ ↓', 'Octave up or down'], ['Any key', 'Hits the drum, when a drum is chosen']]],
  ['Piano roll', [['P, B, E, C', 'Draw, paint, select, cut'], ['Right-drag', 'Erase'], ['Shift+drag', 'Copy'], ['Ctrl+drag', 'Select, whatever the tool'], ['Ctrl+A', 'Choose every note'], ['Ctrl+C, V, D', 'Copy, paste, duplicate after'], ['Arrows', 'Move the chosen notes, Ctrl+↑↓ by an octave'], ['Q', 'Move notes onto the snap'], ['S', 'Slide on or off'], ['Tab', 'Write the brightest suggestion'], ['H', 'Suggestions on or off'], ['G', 'Other channels as ghosts on or off'], ['Shift+G', 'Hear the ghosted patterns too'], ['W', 'The melody and beat wizard'], ['V', 'Sing a melody'], ['F', 'Fit the pattern'], ['Ctrl or Alt+wheel', 'Zoom']]],
  ['Playlist', [['Click', 'Place the pattern'], ['Enter', 'Place it on the chosen track at the playhead'], ['Right-click', 'Remove a clip, with Shift its menu'], ['Double-click', 'Open its notes'], ['Alt+click', 'Cut in two'], ['Ctrl+drag', 'Select clips'], ['Ctrl+C, V, D', 'Copy, paste, duplicate chosen clips'], ['M', 'Mute chosen clips'], ['Ctrl+wheel', 'Zoom'], ['1 to 0', 'Effects over the music, in the game preview']]],
  ['Rack and browser', [['Shift+click a colour', 'Solo'], ['Double-click a name', 'Rename'], ['Right-click', 'Everything else'], ['Double-click a knob', 'Back to its usual value'], ['Right-click a knob', 'Automate it'], ['F', 'Favourite, on a sound or a saved pattern in the browser']]],
  ['Effects', [['Space', 'Hear it'], ['1 to 9', 'Pick a take while evolving'], ['Enter', 'Breed the next nine'], ['Letters, on the retro grid', 'Write notes']]],
];
export function Sheet() { const on = ui.use(u => u.sheet), close = () => ui.set({ sheet: false }); return on ? <Dialog title="Shortcuts" close={close}><div className="sheet">{SHEET.map(([g, l]) => <section key={g}><h3>{g}</h3><dl>{l.map(([k, t]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{t}</dd></div>)}</dl></section>)}</div><div className="row"><a className="dim sm" href="licences.txt" target="_blank" rel="noreferrer">Licences of the work in Fragor</a><button className="main end" autoFocus onClick={close}>Close</button></div></Dialog> : null; }
