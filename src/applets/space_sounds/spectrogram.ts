/**
 * The waterfall (spectrogram) of a sound, and a SETI-style search for narrow notes in it.
 */

import { SR } from "./dsp";

export const FFT_SIZE = 2048;
/** Frequency step between FFT bins (Hz): about 10.8 Hz. */
export const BIN_HZ = SR / FFT_SIZE;
/** At most this many columns, whatever the sound's length. */
const MAX_FRAMES = 1400;

export type Spectrogram = {
  /** Power, frames × (FFT_SIZE / 2) bins. */
  power: Float32Array;
  frames: number;
  bins: number;
  /** Samples between frames. */
  hop: number;
  /** Seconds covered. */
  duration: number;
};

/** In-place radix-2 FFT. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k += 1) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

export function spectrogram(samples: Float32Array): Spectrogram {
  const n = samples.length;
  const hop = Math.max(256, Math.ceil(Math.max(0, n - FFT_SIZE) / MAX_FRAMES));
  const frames = Math.max(1, Math.floor(Math.max(0, n - FFT_SIZE) / hop) + 1);
  const bins = FFT_SIZE / 2;
  const power = new Float32Array(frames * bins);
  const win = new Float64Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i += 1) {
    win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1));
  }
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  for (let f = 0; f < frames; f += 1) {
    const off = f * hop;
    for (let i = 0; i < FFT_SIZE; i += 1) {
      re[i] = (samples[off + i] ?? 0) * win[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < bins; k += 1) {
      power[f * bins + k] = re[k] * re[k] + im[k] * im[k];
    }
  }
  return { power, frames, bins, hop, duration: n / SR };
}

/** Time (s) at the centre of a frame. */
export function frameTime(s: Spectrogram, frame: number): number {
  return (frame * s.hop + FFT_SIZE / 2) / SR;
}

// ─── The picture ────────────────────────────────────────────────────────────

/** Pitch range drawn: 40 Hz to 8 kHz, on a log scale (each octave the same height). */
export const F_MIN = 40;
export const F_MAX = 8000;

export function rowOfFrequency(f: number, rows: number): number {
  return rows * (1 - Math.log(f / F_MIN) / Math.log(F_MAX / F_MIN));
}

/**
 * Brightness 0–255 for each frame (column) and pixel row (top = high pitch), over a 55 dB range
 * below the loudest parts.
 */
export function spectrogramImage(s: Spectrogram, rows: number): Uint8Array {
  const img = new Uint8Array(s.frames * rows);
  // Bin range covered by each pixel row.
  const lo: number[] = [];
  const hi: number[] = [];
  for (let r = 0; r < rows; r += 1) {
    const fTop = F_MIN * (F_MAX / F_MIN) ** (1 - r / rows);
    const fBot = F_MIN * (F_MAX / F_MIN) ** (1 - (r + 1) / rows);
    const b0 = Math.max(1, Math.floor(fBot / BIN_HZ));
    lo.push(b0);
    hi.push(Math.max(b0, Math.min(s.bins - 1, Math.ceil(fTop / BIN_HZ))));
  }
  const db = new Float32Array(s.frames * rows);
  for (let f = 0; f < s.frames; f += 1) {
    const base = f * s.bins;
    for (let r = 0; r < rows; r += 1) {
      // Average the bins a row covers: it keeps the hiss even, where taking the loudest would speckle it.
      let m = 0;
      for (let k = lo[r]; k <= hi[r]; k += 1) {
        m += s.power[base + k];
      }
      db[f * rows + r] = 10 * Math.log10(m / (hi[r] - lo[r] + 1) + 1e-12);
    }
  }
  const sorted = Float32Array.from(db).sort();
  const top = sorted[Math.floor(sorted.length * 0.998)];
  // Dark just above the typical level, so hiss stays dim and anything rising out of it shows.
  const floor = Math.min(top - 12, Math.max(top - 60, sorted[Math.floor(sorted.length * 0.5)] + 4));
  for (let i = 0; i < db.length; i += 1) {
    img[i] = Math.round(255 * Math.max(0, Math.min(1, (db[i] - floor) / (top - floor))));
  }
  return img;
}

// ─── The narrow-note search ─────────────────────────────────────────────────

export type BlockVerdict = "quiet" | "narrow" | "broad";
export type Search = {
  /** One verdict per stretch of about half a second. */
  blocks: { from: number; to: number; verdict: BlockVerdict; peakHz: number }[];
  verdict: "noise" | "narrow" | "broad";
  /** Share of the non-quiet stretches holding a narrow note. */
  narrowShare: number;
};

/** A sharp note stands this many times above the median of its surroundings... */
const SHARP_ABOVE = 6;
/** ...and has fallen below this share of its peak three bins (about 30 Hz) either side. */
const SHARP_FALLOFF = 0.35;
/** Surroundings: up to this many bins either side, leaving out the note itself. */
const NEIGHBOURS = 25;
/** ...and stands this many times above its close neighbours (4 to 10 bins away), so a random spike inside a band of natural hiss doesn't count. */
const SHARP_ABOVE_NEAR = 8;

/**
 * Like SETI's searches, average the power over about half a second (to beat down the noise),
 * then look for sharp notes: frequencies standing far above their own surroundings and falling
 * away within a few bins. Comparing with the surroundings, not the whole band, lets a note be
 * found on top of a broad natural signal (an imagined beacon on the hydrogen line). A stretch
 * counts as "narrow" when one or two such notes hold most of the sharp power: a transmitter puts
 * its power in one exact frequency, while nature spreads its signals out, because many particles
 * at different speeds each add their own frequency.
 */
/** Does the spectrum `a` still hold a sharp note at bin k (±1), against its close neighbours? */
function stillSharp(a: Float64Array, k: number, kMin: number, kMax: number, scratch: number[]): boolean {
  scratch.length = 0;
  for (let j = Math.max(kMin, k - 10); j <= Math.min(kMax, k + 10); j += 1) {
    if (Math.abs(j - k) >= 4) {
      scratch.push(a[j]);
    }
  }
  scratch.sort((x, y) => x - y);
  const close = scratch[Math.floor(scratch.length / 2)] || 1e-12;
  return Math.max(a[k - 1] ?? 0, a[k], a[k + 1] ?? 0) > SHARP_ABOVE_NEAR * close;
}

export function narrowSearch(s: Spectrogram): Search {
  const per = Math.max(1, Math.round((0.5 * SR) / s.hop));
  const blocks: Search["blocks"] = [];
  const avg = new Float64Array(s.bins);
  const firstHalf = new Float64Array(s.bins);
  const secondHalf = new Float64Array(s.bins);
  const sharp = new Float64Array(s.bins);
  const kMin = Math.ceil(F_MIN / BIN_HZ);
  const kMax = Math.min(s.bins - 1, Math.floor(F_MAX / BIN_HZ));
  const around: number[] = [];
  const near: number[] = [];
  for (let f0 = 0; f0 < s.frames; f0 += per) {
    const f1 = Math.min(s.frames, f0 + per);
    avg.fill(0);
    firstHalf.fill(0);
    secondHalf.fill(0);
    const mid = (f0 + f1) / 2;
    for (let f = f0; f < f1; f += 1) {
      const half = f < mid ? firstHalf : secondHalf;
      for (let k = 0; k < s.bins; k += 1) {
        const p = s.power[f * s.bins + k];
        avg[k] += p;
        half[k] += p;
      }
    }
    // Is anything standing out of the hiss at all? (For the strip's "no note stands out".)
    const band = Array.from(avg.subarray(kMin, kMax + 1)).sort((a, b) => a - b);
    const median = band[Math.floor(band.length / 2)] || 1e-12;
    let total = 0;
    let excessAll = 0;
    for (let k = kMin; k <= kMax; k += 1) {
      total += avg[k];
      excessAll += Math.max(0, avg[k] - 4 * median);
    }
    // Sharp power at each frequency.
    sharp.fill(0);
    let sharpAll = 0;
    let p1 = -1;
    for (let k = kMin + 3; k <= kMax - 3; k += 1) {
      const peak = avg[k];
      if (avg[k - 3] >= SHARP_FALLOFF * peak || avg[k + 3] >= SHARP_FALLOFF * peak) {
        continue;
      }
      around.length = 0;
      near.length = 0;
      for (let j = Math.max(kMin, k - NEIGHBOURS); j <= Math.min(kMax, k + NEIGHBOURS); j += 1) {
        const dist = Math.abs(j - k);
        if (dist > 3) {
          around.push(avg[j]);
        }
        if (dist >= 4 && dist <= 10) {
          near.push(avg[j]);
        }
      }
      around.sort((a, b) => a - b);
      near.sort((a, b) => a - b);
      const local = around[Math.floor(around.length / 2)] || 1e-12;
      const close = near[Math.floor(near.length / 2)] || 1e-12;
      if (peak > SHARP_ABOVE * local && peak > SHARP_ABOVE_NEAR * close) {
        sharp[k] = peak - local;
        sharpAll += sharp[k];
        if (p1 < 0 || sharp[k] > sharp[p1]) {
          p1 = k;
        }
      }
    }
    let p2 = -1;
    for (let k = kMin; k <= kMax; k += 1) {
      if (sharp[k] > 0 && Math.abs(k - p1) > 3 && (p2 < 0 || sharp[k] > sharp[p2])) {
        p2 = k;
      }
    }
    let inPeaks = 0;
    for (let k = kMin; k <= kMax; k += 1) {
      if (Math.abs(k - p1) <= 2 || (p2 >= 0 && Math.abs(k - p2) <= 2)) {
        inPeaks += sharp[k];
      }
    }
    // A transmitter keeps going: the note must be there in both halves of the stretch, not just a
    // chance spike in a moment of natural hiss.
    const lasts = p1 >= 0 && (f1 - f0 < 2 || (stillSharp(firstHalf, p1, kMin, kMax, near) && stillSharp(secondHalf, p1, kMin, kMax, near)));
    const narrow = lasts && inPeaks >= 0.6 * sharpAll;
    const verdict: BlockVerdict = narrow ? "narrow" : excessAll < 0.02 * total ? "quiet" : "broad";
    let loudest = kMin;
    for (let k = kMin; k <= kMax; k += 1) {
      if (avg[k] > avg[loudest]) {
        loudest = k;
      }
    }
    blocks.push({
      from: frameTime(s, f0) - FFT_SIZE / 2 / SR,
      to: frameTime(s, f1 - 1) + FFT_SIZE / 2 / SR,
      verdict,
      peakHz: (narrow ? p1 : loudest) * BIN_HZ
    });
  }
  const loud = blocks.filter((b) => b.verdict !== "quiet");
  const narrow = loud.filter((b) => b.verdict === "narrow").length;
  const narrowShare = loud.length ? narrow / loud.length : 0;
  return {
    blocks,
    narrowShare,
    verdict: loud.length < Math.max(1, 0.1 * blocks.length) ? "noise" : narrowShare >= 0.5 ? "narrow" : "broad"
  };
}
