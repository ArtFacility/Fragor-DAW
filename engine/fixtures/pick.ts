/** Every nth sample, in whole hundred-thousandths: enough to notice any change in a waveform. */
export const pick = (a: Float32Array, n = 389) => Array.from({ length: Math.floor(a.length / n) }, (_, i) => Math.round(a[i * n]! * 1e5));
