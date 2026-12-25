// Stands in for the process that opens plugins, where no plugin can be compiled for the test: a sine per key with one knob.
import { createInterface } from 'node:readline';
let gain = 0.5, changed = 0, shown = false; const out = (o, raw = Buffer.alloc(0)) => { process.stdout.write(JSON.stringify({ window: true, shown, changed, ...o, bytes: raw.length }) + '\n'); if (raw.length) process.stdout.write(raw); }, params = () => ({ params: [{ id: 3, name: 'Gain', group: 'Out', min: 0, max: 1, def: 0.5, value: gain, text: Math.round(gain * 100) + ' %' }] });
for await (const line of createInterface({ input: process.stdin })) {
  const a = JSON.parse(line);
  if (a.do === 'scan') { if (a.file.includes('broken')) process.exit(3); out({ found: [{ id: 'test.beep', name: a.file.includes('vst3') ? 'Beep 3' : 'Beep', vendor: 'Nobody', version: '1.0', features: ['instrument', 'synthesizer'] }] }); }
  else if (a.do === 'open') { if (a.state) gain = Buffer.from(a.state, 'base64').readDoubleLE(0); out(params()); }
  else if (a.do === 'params') out(params()); else if (a.do === 'set') { gain = a.value; out({ text: Math.round(gain * 100) + ' %' }); }
  else if (a.do === 'state') { const b = Buffer.alloc(8); b.writeDoubleLE(gain); out({}, b); }
  else if (a.do === 'show') { shown = true; gain = 0.125; changed++; out({}); } else if (a.do === 'hide') { shown = false; out({}); }
  else if (a.do === 'render') { if (a.notes.some(n => n.k === 127)) process.exit(2); const n = Math.round(a.secs * a.rate), f = new Float32Array(n * 2); for (const x of a.notes) { const w = 2 * Math.PI * 440 * 2 ** ((x.k - 69) / 12) / a.rate, from = Math.round(x.t * a.rate), to = Math.min(n, Math.round((x.t + x.d) * a.rate)); for (let i = from; i < to; i++) { const y = Math.sin(w * (i - from)) * x.v * gain; f[i * 2] += y; f[i * 2 + 1] += y / 2; } } out({}, Buffer.from(f.buffer)); }
  else out({});
}
