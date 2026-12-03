/**
 * Small sound-synthesis kit: every signal is computed sample by sample into a Float32Array,
 * seeded so the same signal always sounds (and looks) the same, then handed to Web Audio.
 */

import { gaussian, nextRandom, type Rng } from "../../core/seededRng";

/** Samples per second. Low enough to synthesise quickly, high enough for pitches up to 11 kHz. */
export const SR = 22050;

export function makeBuffer(seconds: number): Float32Array {
  return new Float32Array(Math.max(1, Math.round(seconds * SR)));
}

const idx = (t: number): number => Math.round(t * SR);

/** Add white noise (uniform, ±level) between two times. */
export function addNoise(out: Float32Array, rng: Rng, level: number, from = 0, to = out.length / SR): void {
  const a = Math.max(0, idx(from));
  const b = Math.min(out.length, idx(to));
  for (let i = a; i < b; i += 1) {
    out[i] += level * (2 * nextRandom(rng) - 1);
  }
}

/** One-pole low-pass filter, in place. */
export function lowpass(buf: Float32Array, cutoff: number): void {
  const a = 1 - Math.exp((-2 * Math.PI * cutoff) / SR);
  let y = 0;
  for (let i = 0; i < buf.length; i += 1) {
    y += a * (buf[i] - y);
    buf[i] = y;
  }
}

/** One-pole high-pass filter, in place. */
export function highpass(buf: Float32Array, cutoff: number): void {
  const a = Math.exp((-2 * Math.PI * cutoff) / SR);
  let prevX = 0;
  let y = 0;
  for (let i = 0; i < buf.length; i += 1) {
    const x = buf[i];
    y = a * (y + x - prevX);
    prevX = x;
    buf[i] = y;
  }
}

/**
 * A pure tone whose pitch and loudness can change over time (phase accumulated, so glides are
 * smooth). `freq` and `amp` take the time since `start`. Optional harmonics: relative amplitudes
 * of 2f, 3f, ...
 */
export function addTone(
  out: Float32Array,
  start: number,
  dur: number,
  freq: (t: number) => number,
  amp: (t: number) => number,
  harmonics: number[] = [],
  phase0 = 0
): void {
  const a = Math.max(0, idx(start));
  const b = Math.min(out.length, idx(start + dur));
  let phase = phase0;
  for (let i = a; i < b; i += 1) {
    const t = i / SR - start;
    const f = freq(t);
    phase += (2 * Math.PI * f) / SR;
    let v = Math.sin(phase);
    for (let h = 0; h < harmonics.length; h += 1) {
      if ((h + 2) * f < SR / 2) {
        v += harmonics[h] * Math.sin((h + 2) * phase);
      }
    }
    out[i] += amp(t) * v;
  }
}

/**
 * Noise through a band-pass filter whose centre can glide: a natural "note" made by many
 * particles at once, so it always has some width (relative width 1/q). Loudness is normalised
 * so `amp` is roughly the RMS level whatever the width. `q` may depend on the centre frequency.
 */
export function addBandNoise(
  out: Float32Array,
  rng: Rng,
  start: number,
  dur: number,
  freq: (t: number) => number,
  q: number | ((f: number) => number),
  amp: (t: number) => number
): void {
  const a = Math.max(0, idx(start));
  const b = Math.min(out.length, idx(start + dur));
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  let b0 = 0;
  let a1 = 0;
  let a2 = 0;
  let norm = 1;
  for (let i = a; i < b; i += 1) {
    const t = i / SR - start;
    if ((i - a) % 32 === 0) {
      // RBJ band-pass with 0 dB peak gain, recomputed every 32 samples as the centre glides.
      const f = Math.min(SR * 0.45, Math.max(20, freq(t)));
      const w0 = (2 * Math.PI * f) / SR;
      const qf = typeof q === "number" ? q : Math.max(1, q(f));
      const alpha = Math.sin(w0) / (2 * qf);
      const a0 = 1 + alpha;
      b0 = alpha / a0;
      a1 = (-2 * Math.cos(w0)) / a0;
      a2 = (1 - alpha) / a0;
      // White noise of variance 1/3 through a band of noise-equivalent width (π/2)(f/q).
      const share = ((Math.PI / 2) * (f / qf)) / (SR / 2);
      norm = 1 / Math.sqrt(share / 3);
    }
    const x = 2 * nextRandom(rng) - 1;
    const y = b0 * x - b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    out[i] += amp(t) * norm * y;
  }
}

/** A short broadband tick: a burst of noise dying away in `decay` seconds. */
export function addClick(out: Float32Array, rng: Rng, t: number, amp: number, decay: number): void {
  const a = Math.max(0, idx(t));
  const n = Math.min(out.length - a, Math.ceil(decay * 6 * SR));
  let smooth = 0;
  for (let k = 0; k < n; k += 1) {
    // Light smoothing takes the harshest top off the tick.
    smooth += 0.6 * (2 * nextRandom(rng) - 1 - smooth);
    out[a + k] += amp * smooth * Math.exp(-k / (decay * SR));
  }
}

/**
 * A slowly wandering value between 0 and 1 (smoothed random walk), sampled at time t. Built once
 * per signal with `wander(rng, seconds, timescale)`, then read with the returned function.
 */
export function wander(rng: Rng, seconds: number, timescale: number): (t: number) => number {
  const step = timescale / 4;
  const n = Math.ceil(seconds / step) + 2;
  const pts: number[] = [];
  let v = nextRandom(rng);
  for (let i = 0; i < n; i += 1) {
    v = Math.min(1, Math.max(0, v + 0.35 * gaussian(rng)));
    pts.push(v);
  }
  // Smooth the knots, then interpolate between them.
  const sm = pts.map((_, i) => (pts[Math.max(0, i - 1)] + 2 * pts[i] + pts[Math.min(n - 1, i + 1)]) / 4);
  return (t: number) => {
    const x = Math.max(0, t / step);
    const i = Math.min(n - 2, Math.floor(x));
    const f = Math.min(1, x - i);
    const s = f * f * (3 - 2 * f);
    return sm[i] * (1 - s) + sm[i + 1] * s;
  };
}

/** Fade in and out over `secs` at each end, so nothing starts or stops with a pop. */
export function fadeEdges(buf: Float32Array, secs = 0.08): void {
  const n = Math.min(Math.floor(buf.length / 2), idx(secs));
  for (let k = 0; k < n; k += 1) {
    const g = k / n;
    buf[k] *= g;
    buf[buf.length - 1 - k] *= g;
  }
}

/** Scale to a comfortable loudness (RMS target), never letting the peak clip. */
export function normalise(buf: Float32Array, rms = 0.14, peakMax = 0.92): void {
  let sum = 0;
  let peak = 0;
  for (let i = 0; i < buf.length; i += 1) {
    sum += buf[i] * buf[i];
    peak = Math.max(peak, Math.abs(buf[i]));
  }
  const r = Math.sqrt(sum / buf.length);
  if (r === 0 || peak === 0) {
    return;
  }
  const g = Math.min(rms / r, peakMax / peak);
  for (let i = 0; i < buf.length; i += 1) {
    buf[i] *= g;
  }
}

/** Smooth bump: 0 outside [a, b], rising to 1 in the middle. */
export function bump(t: number, a: number, b: number): number {
  if (t <= a || t >= b) {
    return 0;
  }
  return Math.sin((Math.PI * (t - a)) / (b - a)) ** 2;
}

/** Attack-then-decay envelope: rises over `attack` seconds, then falls by e every `decay`. */
export function attackDecay(t: number, attack: number, decay: number): number {
  if (t < 0) {
    return 0;
  }
  return t < attack ? t / attack : Math.exp(-(t - attack) / decay);
}
