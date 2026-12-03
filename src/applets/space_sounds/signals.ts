/**
 * The catalogue: every signal, what it is, how it is made audible, and how to synthesise it.
 * None of these is a recording. Each is computed to follow the physics of the real signal
 * (the sweep of a whistler, a pulsar's period, a black-hole chirp), and each says honestly how
 * it was shifted or sped up to fit human hearing.
 */

import { createRng, nextRandom, type Rng } from "../../core/seededRng";
import { ARECIBO_BITS, ARECIBO_BITS_PER_SECOND } from "./arecibo";
import {
  addBandNoise,
  addClick,
  addNoise,
  addTone,
  attackDecay,
  bump,
  fadeEdges,
  highpass,
  lowpass,
  makeBuffer,
  normalise,
  SR,
  wander
} from "./dsp";

export type Kind = "natural" | "human" | "unknown";
export type Group = "earth" | "solar" | "galaxy" | "far" | "people" | "unknown";
/** What carries the signal: only radio signals go through the SETI narrow-note search. */
export type Messenger = "radio" | "sound" | "gravity" | "magnetic";
export type PulsarId = "b1919" | "b0329" | "vela" | "crab" | "j0437";

export type SoundOptions = {
  pulsar: PulsarId;
  /** Fast radio burst: electrons along the way (dispersion measure, pc/cm³). */
  dm: number;
  /** Merging pair's chirp mass, in Suns. */
  chirpMass: number;
  /** Play the gravitational-wave chirp two octaves higher, for small speakers. */
  gwRaise: boolean;
  /** Electrons per cubic centimetre around Voyager 1. */
  density: number;
  /** Wow! signal at its real 72 seconds rather than sped up to 12. */
  wowReal: boolean;
  /** Arecibo message 10 times faster than it was sent. */
  areciboFast: boolean;
  /** Hydrogen line: galactic longitude the telescope points along (degrees; 0 = the galactic centre). */
  longitude: number;
  /** Hydrogen line: add an imagined alien beacon tuned to hydrogen's frequency. */
  beacon: boolean;
};

export const DEFAULT_OPTIONS: SoundOptions = {
  pulsar: "b1919",
  dm: 500,
  chirpMass: 28,
  gwRaise: false,
  density: 0.1,
  wowReal: false,
  longitude: 30,
  beacon: false,
  areciboFast: true
};

type Text = string | ((o: SoundOptions) => string);
export const textOf = (t: Text, o: SoundOptions): string => (typeof t === "string" ? t : t(o));

export type OptionKey = "pulsar" | "dm" | "chirpMass" | "density" | "wowReal" | "areciboFast" | "longitude" | "beacon";

export type SpaceSignal = {
  id: string;
  name: string;
  group: Group;
  kind: Kind;
  messenger: Messenger;
  /** Where it comes from. */
  where: Text;
  /** The real signal's frequency or band. */
  real: Text;
  /** How it was made audible. */
  heard: Text;
  about: Text;
  /** Options shown for this signal. */
  options?: OptionKey[];
  /** The quiz's verdict for a human-made signal that is easy to mistake: shown after answering. */
  quizNote?: string;
  synth: (rng: Rng, o: SoundOptions) => Float32Array;
};

export const GROUPS: { id: Group; label: string }[] = [
  { id: "earth", label: "Earth's sky" },
  { id: "solar", label: "The Solar System" },
  { id: "galaxy", label: "Our galaxy" },
  { id: "far", label: "Far away" },
  { id: "people", label: "Made by people" },
  { id: "unknown", label: "Unexplained" }
];

export const KIND_LABEL: Record<Kind, string> = { natural: "Natural", human: "Made by people", unknown: "Unexplained" };
/** Short form for the big readout. */
export const KIND_SHORT: Record<Kind, string> = { natural: "Nature", human: "People", unknown: "Unknown" };
export const KIND_COLOUR: Record<Kind, string> = { natural: "#5fd3bd", human: "#ff8f86", unknown: "#b9a3ff" };
export const MESSENGER_LABEL: Record<Messenger, string> = {
  radio: "Radio waves",
  sound: "Sound in air or gas",
  gravity: "Gravitational waves",
  magnetic: "Magnetic field"
};

// ─── Shared pieces ──────────────────────────────────────────────────────────

/** The hiss of the sky and the receiver, under every radio signal. */
function receiverHiss(out: Float32Array, rng: Rng, level: number, cutoff = 6000): void {
  const h = makeBuffer(out.length / SR);
  addNoise(h, rng, level);
  lowpass(h, cutoff);
  for (let i = 0; i < out.length; i += 1) {
    out[i] += h[i];
  }
}

/** Times of a Poisson process with the given rate (per second) between two times. */
function poissonTimes(rng: Rng, rate: number, from: number, to: number): number[] {
  const times: number[] = [];
  let t = from;
  for (;;) {
    t += -Math.log(1 - nextRandom(rng)) / rate;
    if (t >= to) {
      return times;
    }
    times.push(t);
  }
}

function finish(out: Float32Array, rms = 0.14): Float32Array {
  fadeEdges(out);
  normalise(out, rms);
  return out;
}

/** Wind in Mars's thin air: muffled, gusting noise. */
function marsWind(out: Float32Array, rng: Rng, level: number): void {
  const w = makeBuffer(out.length / SR);
  addNoise(w, rng, 1);
  lowpass(w, 260);
  lowpass(w, 520);
  const gust = wander(rng, out.length / SR, 1.6);
  for (let i = 0; i < out.length; i += 1) {
    const g = gust(i / SR);
    out[i] += level * w[i] * (0.15 + g * g);
  }
}

// ─── Pulsars ────────────────────────────────────────────────────────────────

export const PULSARS: Record<PulsarId, { label: string; period: number; text: string }> = {
  b1919: {
    label: "B1919+21",
    period: 1.3373,
    text: "The first pulsar ever found, by Jocelyn Bell in 1967. Its ticks were so regular that it was nicknamed LGM-1, for Little Green Men, until more were found and a spinning dead star explained them all."
  },
  b0329: {
    label: "B0329+54",
    period: 0.7145,
    text: "One of the brightest pulsars in the northern sky: 1.4 turns a second."
  },
  vela: {
    label: "Vela",
    period: 0.0893,
    text: "Left by a star that exploded about 11,000 years ago. 11 turns a second, so the ticks become a rattle."
  },
  crab: {
    label: "Crab",
    period: 0.0337,
    text: "Left by the supernova recorded by astronomers in China in 1054. 30 turns a second: a buzz."
  },
  j0437: {
    label: "J0437−4715",
    period: 0.005757,
    text: "A millisecond pulsar, spun up by a companion star. 174 turns a second, so the ticks merge into a note, close to the F below middle C."
  }
};

// ─── Gravitational waves ────────────────────────────────────────────────────

/** G M☉ / c³, in seconds. */
const SUN_TIME = 4.925e-6;

/** Gravitational-wave frequency (Hz) a time τ (s) before merger, for chirp mass mc (Suns). */
export function chirpFrequency(tau: number, mc: number): number {
  return (1 / Math.PI) * (5 / (256 * tau)) ** (3 / 8) * (mc * SUN_TIME) ** (-5 / 8);
}

/** Time left before merger (s) once the wave reaches frequency f (Hz). */
export function timeToMerger(f: number, mc: number): number {
  return (5 / 256) * (Math.PI * f) ** (-8 / 3) * (mc * SUN_TIME) ** (-5 / 3);
}

/** Frequency at the merger itself: about 16,000 Hz divided by the pair's total mass in Suns. */
export function mergerFrequency(mc: number): number {
  const total = mc / 0.4353; // equal masses: chirp mass = 0.435 × total
  return Math.min(1500, 1.6e4 / total);
}

/** The audible chirp starts at 30 Hz, or 8 s before merger for light pairs that take longer. */
export function chirpLength(mc: number): number {
  return Math.min(timeToMerger(30, mc), 8) - timeToMerger(mergerFrequency(mc), mc);
}

// ─── Fast radio bursts ──────────────────────────────────────────────────────

/** Band shown: 400 MHz to 1.5 GHz. Delays follow 1/ν², sped up about 7 times. */
const FRB_TOP = 1.5;
const FRB_BOTTOM = 0.4;
const FRB_DELAY = 6e-4;

export function frbSweepSeconds(dm: number): number {
  return FRB_DELAY * dm * (FRB_BOTTOM ** -2 - FRB_TOP ** -2);
}

/** Rough light-travel distance for a burst's dispersion measure, in billions of light-years. */
export function frbDistanceGly(dm: number): number {
  const z = Math.max(0, (dm - 100) / 935);
  return 13.8 * (1 - (1 + z) ** -1.2);
}

/** Voyager 1: the electrons' natural ringing frequency, 8.98 kHz × √(n per cm³). */
export function plasmaFrequency(density: number): number {
  return 8980 * Math.sqrt(density);
}

// ─── Hydrogen across the Milky Way ──────────────────────────────────────────

/**
 * A simple rotating Milky Way: the Sun 8.5 kpc from the centre, every orbit moving at 220 km/s (a
 * flat rotation curve), hydrogen from 3 to about 16 kpc, brighter in four spiral arms. Looking
 * along longitude l, gas at distance R from the centre moves toward or away from us at
 * v = 220 km/s × sin l × (8.5 / R − 1).
 */
export const GALAXY = { sunR: 8.5, speed: 220, armPitchDeg: 12, arms: 4 };
/** Heard pitch of gas at rest, and hertz per km/s of motion (in reality 1 km/s shifts it by 4.7 kHz). */
export const HI_PITCH = { rest: 1300, hzPerKms: 5 };

/** Hydrogen density (arbitrary units) at a point in the disk; the Sun is at (0, sunR). */
export function hydrogenAt(x: number, y: number): number {
  const R = Math.hypot(x, y);
  if (R < 3) {
    return 0;
  }
  const disk = R < 14 ? 1 : Math.exp(-(R - 14) / 2.5);
  const theta = Math.atan2(y, x);
  const phase = GALAXY.arms * (theta - Math.log(R / GALAXY.sunR) / Math.tan((GALAXY.armPitchDeg * Math.PI) / 180));
  return disk * (0.35 + 2.5 * (0.5 + 0.5 * Math.cos(phase)) ** 6);
}

/** Speed (km/s) toward (−) or away from (+) us of gas at distance d (kpc) along longitude l. */
export function lineOfSightVelocity(lDeg: number, d: number): number {
  const l = (lDeg * Math.PI) / 180;
  const R = Math.hypot(d * Math.sin(l), GALAXY.sunR - d * Math.cos(l));
  return GALAXY.speed * Math.sin(l) * (GALAXY.sunR / R - 1);
}

/** Point at distance d (kpc) from the Sun along longitude l, in disk coordinates. */
export function alongSight(lDeg: number, d: number): { x: number; y: number } {
  const l = (lDeg * Math.PI) / 180;
  return { x: d * Math.sin(l), y: GALAXY.sunR - d * Math.cos(l) };
}

/**
 * The hydrogen line seen along longitude l: emission in 5 km/s velocity bins from −250 to +250,
 * summed along the line of sight and smoothed by the gas's own random motions (10 km/s).
 */
export function hydrogenProfile(lDeg: number): { v: number[]; w: number[] } {
  const v: number[] = [];
  for (let x = -250; x <= 250; x += 5) {
    v.push(x);
  }
  const raw = new Array<number>(v.length).fill(0);
  for (let d = 0.025; d < 25; d += 0.05) {
    const p = alongSight(lDeg, d);
    const n = hydrogenAt(p.x, p.y);
    if (n > 0) {
      const i = Math.round((lineOfSightVelocity(lDeg, d) + 250) / 5);
      if (i >= 0 && i < v.length) {
        raw[i] += n * 0.05;
      }
    }
  }
  const sigma = 10 / 5;
  const w = raw.map((_, i) => {
    let sum = 0;
    for (let j = 0; j < raw.length; j += 1) {
      sum += raw[j] * Math.exp(-0.5 * ((i - j) / sigma) ** 2);
    }
    return sum;
  });
  const max = Math.max(...w);
  return { v, w: w.map((x) => x / max) };
}

/** The imagined beacon: a transmitter on a star moving at +40 km/s, tuned to hydrogen's frequency. */
export const BEACON_VELOCITY = 40;

// ─── The Wow! signal ────────────────────────────────────────────────────────

/** Big Ear's printout: 6EQUJ5, strength in multiples of the noise, one value per 12 s. */
export const WOW_VALUES = [6, 14, 26, 30, 19, 5];
export const WOW_CHARS = ["6", "E", "Q", "U", "J", "5"];

// ─── The catalogue ──────────────────────────────────────────────────────────

export const SIGNALS: SpaceSignal[] = [
  {
    id: "whistlers",
    name: "Whistlers",
    group: "earth",
    kind: "natural",
    messenger: "radio",
    where: "Earth's magnetic field",
    real: "Radio at 0.5–10 kHz: already the pitch of sound",
    heard: "Played as is: a long wire and an amplifier turn it straight into sound",
    about:
      "Lightning on the far side of the world. Its radio crackle travels along Earth's magnetic field to the other hemisphere, and the high pitches arrive first, so each click stretches into a falling whistle. Some bounce back for a second, longer whistle.",
    synth(rng) {
      const T = 12;
      const out = makeBuffer(T);
      receiverHiss(out, rng, 0.04);
      for (const t of poissonTimes(rng, 6, 0, T)) {
        addClick(out, rng, t, 0.15 + 0.6 * nextRandom(rng) ** 3, 0.0015);
      }
      const whistle = (ts: number, D: number, amp: number): void => {
        // Arrival time t = D / √f: the higher the pitch, the sooner it arrives.
        const ta = D / Math.sqrt(8000);
        const tb = D / Math.sqrt(400);
        addBandNoise(out, rng, ts + ta, tb - ta, (t) => (D / (t + ta)) ** 2, (f) => Math.min(10, f / 120), (t) => amp * attackDecay(t, 0.05, (tb - ta) * 0.5));
      };
      for (const s of [0.6, 3.8, 6.6, 9.2]) {
        const ts = s + 0.3 * nextRandom(rng);
        const D = 34 + 14 * nextRandom(rng);
        addClick(out, rng, ts, 1.2, 0.002);
        whistle(ts, D, 0.3);
        if (nextRandom(rng) < 0.6) {
          whistle(ts, 2 * D, 0.1);
        }
      }
      return finish(out);
    }
  },
  {
    id: "chorus",
    name: "Dawn chorus",
    group: "earth",
    kind: "natural",
    messenger: "radio",
    where: "Earth's radiation belts",
    real: "Radio at 0.5–5 kHz: already the pitch of sound",
    heard: "Played as is, like whistlers",
    about:
      "Electrons trapped in Earth's radiation belts hand energy to radio waves as they spiral, in rising chirps. It is heard best around dawn and was named for sounding like birds. Spacecraft record it in space, and ground stations hear it too.",
    synth(rng) {
      const T = 10;
      const out = makeBuffer(T);
      receiverHiss(out, rng, 0.025, 5000);
      let t = 0.1;
      for (;;) {
        const burst = 0.35 + 0.65 * Math.sin((Math.PI * t) / 3.1) ** 2;
        t += -Math.log(1 - nextRandom(rng)) / (8 * burst);
        if (t > T - 0.5) {
          break;
        }
        const f0 = 1300 + 900 * nextRandom(rng);
        const f1 = f0 * (1.5 + 0.6 * nextRandom(rng));
        const len = 0.15 + 0.3 * nextRandom(rng);
        const amp = (0.08 + 0.12 * nextRandom(rng)) * burst;
        addBandNoise(out, rng, t, len, (x) => f0 * (f1 / f0) ** (x / len), 14, (x) => amp * bump(x, 0, len));
      }
      return finish(out);
    }
  },
  {
    id: "sun",
    name: "The Sun ringing",
    group: "solar",
    kind: "natural",
    messenger: "sound",
    where: "Inside the Sun",
    real: "Sound waves near 3 millihertz: one wobble every 5 minutes",
    heard: "Sped up 100,000 times: about two weeks of wobbling in 12 seconds",
    about:
      "The Sun's surface rises and falls in a slow 5-minute rhythm, driven by sound waves bouncing around inside it. Satellites measure it from the Doppler shift of sunlight. Each note is one way the whole Sun can ring, evenly spaced like a bell's, and their exact pitches tell us what the Sun is like deep inside.",
    synth(rng) {
      const T = 12;
      const out = makeBuffer(T);
      const speedUp = 1e5;
      // Real solar values: notes spaced by 135 µHz, loudest near 3,090 µHz.
      const spacing = 135.1e-6;
      const peak = 3090e-6;
      for (let n = 14; n <= 31; n += 1) {
        for (let l = 0; l <= 2; l += 1) {
          const nu = spacing * (n + l / 2 + 1.45) - l * (l + 1) * 1.5e-6;
          const env = Math.exp(-0.5 * ((nu - peak) / 330e-6) ** 2) * [1, 1.5, 0.5][l];
          if (env < 0.03) {
            continue;
          }
          const level = wander(rng, T, 2.5);
          addTone(out, 0, T, () => nu * speedUp, (t) => 0.05 * env * (0.25 + level(t) ** 2), [], 2 * Math.PI * nextRandom(rng));
        }
      }
      addNoise(out, rng, 0.003);
      return finish(out);
    }
  },
  {
    id: "solar-storm",
    name: "A solar radio storm",
    group: "solar",
    kind: "natural",
    messenger: "radio",
    where: "The Sun's outer atmosphere",
    real: "Radio sweeping down from about 500 MHz to 1 MHz",
    heard: "Shifted down into hearing range; the falling sweep is real",
    about:
      "Flares on the Sun fire beams of fast electrons outward. As each beam rushes through thinner and thinner gas, the gas rings at lower and lower radio frequencies, so each burst falls in pitch. Space-weather forecasters watch for them, because a big storm can disturb radio and GPS on Earth.",
    synth(rng) {
      const T = 10;
      const out = makeBuffer(T);
      receiverHiss(out, rng, 0.05);
      const starts = [
        ...poissonTimes(rng, 5, 0.4, 2.8),
        ...poissonTimes(rng, 7, 4.2, 5.6),
        ...poissonTimes(rng, 4, 7.0, 8.6)
      ];
      for (const s of starts) {
        const top = 3500 * (0.8 + 0.45 * nextRandom(rng));
        const d = 0.5 + 0.6 * nextRandom(rng);
        const amp = 0.08 + 0.12 * nextRandom(rng);
        const f = (t: number): number => top * (250 / top) ** (t / d);
        addBandNoise(out, rng, s, d, f, 5, (t) => amp * attackDecay(t, 0.03, d * 0.45));
        // A second sweep an octave up: the gas rings at its own frequency and at twice it.
        addBandNoise(out, rng, s, d, (t) => Math.min(9000, 2 * f(t)), 5, (t) => 0.5 * amp * attackDecay(t, 0.03, d * 0.45));
      }
      return finish(out);
    }
  },
  {
    id: "jupiter",
    name: "Jupiter",
    group: "solar",
    kind: "natural",
    messenger: "radio",
    where: "Jupiter's auroras",
    real: "Radio near 20 MHz",
    heard: "As a shortwave radio turns it into sound",
    about:
      "Jupiter's auroras broadcast radio far stronger than Earth's, often set off by its volcanic moon Io. On a shortwave radio near 20 MHz it sounds like waves on a beach, with the odd burst of popcorn. Amateur radio astronomers record it with simple wire antennas.",
    synth(rng) {
      const T = 12;
      const out = makeBuffer(T);
      receiverHiss(out, rng, 0.04, 3500);
      const w = makeBuffer(T);
      addNoise(w, rng, 1);
      highpass(w, 150);
      lowpass(w, 2400);
      lowpass(w, 2400);
      // Slow swells: the "waves on a beach".
      const knots: [number, number][] = [[0, 0.06]];
      let t = 0;
      while (t < T) {
        const rise = 0.4 + 0.5 * nextRandom(rng);
        const fall = 0.9 + 0.9 * nextRandom(rng);
        knots.push([t + rise, 0.5 + 0.45 * nextRandom(rng)], [t + rise + fall, 0.06]);
        t += rise + fall;
      }
      let k = 0;
      for (let i = 0; i < out.length; i += 1) {
        const ti = i / SR;
        while (k < knots.length - 2 && knots[k + 1][0] < ti) {
          k += 1;
        }
        const [t0, v0] = knots[k];
        const [t1, v1] = knots[k + 1];
        out[i] += w[i] * (v0 + ((v1 - v0) * (ti - t0)) / Math.max(1e-6, t1 - t0));
      }
      // Popcorn: clusters of very short bursts.
      for (const c of [4.2, 8.6]) {
        const n = 18 + Math.floor(18 * nextRandom(rng));
        for (let j = 0; j < n; j += 1) {
          addClick(out, rng, c + 0.7 * nextRandom(rng), 0.5 + 0.9 * nextRandom(rng), 0.003);
        }
      }
      return finish(out);
    }
  },
  {
    id: "saturn",
    name: "Saturn's auroras",
    group: "solar",
    kind: "natural",
    messenger: "radio",
    where: "Saturn's auroras",
    real: "Radio at about 100–400 kHz, recorded by Cassini",
    heard: "Shifted down into hearing range and sped up",
    about:
      "Saturn's auroras broadcast radio too, in eerie rising and falling tones. Cassini recorded them for 13 years. Their rhythm follows the planet's spin, which is how astronomers tried to time a day on a world with no solid surface to watch.",
    synth(rng) {
      const T = 12;
      const out = makeBuffer(T);
      receiverHiss(out, rng, 0.03);
      for (let layer = 0; layer < 3; layer += 1) {
        const base = 500 + 900 * nextRandom(rng);
        const p1 = 3 + 3 * nextRandom(rng);
        const p2 = 1 + nextRandom(rng);
        const ph = 2 * Math.PI * nextRandom(rng);
        const level = wander(rng, T, 1.5);
        addBandNoise(
          out,
          rng,
          0,
          T,
          (t) => base * 2 ** (0.7 * Math.sin((2 * Math.PI * t) / p1 + ph) + 0.25 * Math.sin((2 * Math.PI * t) / p2)),
          (f) => Math.min(9, f / 100),
          (t) => 0.12 * level(t) ** 2
        );
      }
      for (const s of poissonTimes(rng, 0.6, 0.5, T - 1)) {
        const f0 = 600 + 700 * nextRandom(rng);
        addBandNoise(out, rng, s, 0.7, (t) => f0 * 2 ** (t / 0.7), (f) => Math.min(9, f / 100), (t) => 0.12 * bump(t, 0, 0.7));
      }
      return finish(out);
    }
  },
  {
    id: "comet",
    name: "The singing comet",
    group: "solar",
    kind: "natural",
    messenger: "magnetic",
    where: "Comet 67P/Churyumov–Gerasimenko",
    real: "Magnetic-field wobbles at 40–50 millihertz",
    heard: "Sped up 10,000 times",
    about:
      "In 2014 the Rosetta spacecraft's magnetometer found the comet's surroundings 'singing': gas boiling off the comet, struck by the solar wind, set the magnetic field wobbling. Nobody had expected it. This copy imitates the sped-up version the mission released.",
    synth(rng) {
      const T = 10;
      const out = makeBuffer(T);
      addNoise(out, rng, 0.01);
      const pitch = wander(rng, T, 1.2);
      const clicks = wander(rng, T, 0.12);
      addBandNoise(out, rng, 0, T, (t) => 450 * 2 ** (0.5 * (pitch(t) - 0.5)), 7, (t) => 0.3 * (0.15 + clicks(t) ** 3));
      return finish(out);
    }
  },
  {
    id: "mars-wind",
    name: "Wind on Mars",
    group: "solar",
    kind: "natural",
    messenger: "sound",
    where: "Jezero crater, Mars",
    real: "Sound in Mars's thin air, recorded by Perseverance's microphone",
    heard: "Played as is: the only true sound here heard by a microphone on another world",
    about:
      "Air moving past a microphone on Mars. Its air is about 1% as thick as Earth's, so sounds are quieter, and high pitches fade over short distances: Mars is a muffled place. Perseverance also found that sound travels at two speeds there, high pitches a little faster than low ones.",
    synth(rng) {
      const T = 10;
      const out = makeBuffer(T);
      marsWind(out, rng, 1);
      addNoise(out, rng, 0.004);
      return finish(out);
    }
  },
  {
    id: "static",
    name: "Radio static",
    group: "galaxy",
    kind: "natural",
    messenger: "radio",
    where: "Most of the sky",
    real: "Radio at every frequency",
    heard: "Noise sounds the same at any frequency: a receiver turns it into hiss",
    about:
      "What a radio telescope hears almost everywhere it points: electrons spiralling in the Milky Way's magnetic field, warm gas, and the receiver's own electronics. Every other radio signal has to rise out of this.",
    synth(rng) {
      const out = makeBuffer(8);
      receiverHiss(out, rng, 1);
      return finish(out);
    }
  },
  {
    id: "hydrogen",
    name: "Hydrogen's 21 cm line",
    group: "galaxy",
    kind: "natural",
    messenger: "radio",
    where: (o) => `Hydrogen gas along galactic longitude ${o.longitude}°${o.longitude === 0 ? ", toward the centre" : o.longitude === 180 ? ", directly away from the centre" : ""}`,
    real: "1420.4 MHz (21 cm), Doppler-shifted by the gas's motion",
    heard: (o) =>
      `Gas at rest is heard at 1.3 kHz; every 1 km/s of motion shifts it 5 Hz (4.7 kHz in reality), higher for gas coming toward us.${o.beacon ? " The beacon is imagined." : ""}`,
    about: (o) =>
      "Hydrogen, the most common atom, gives out radio at 1420 MHz. That makes it a natural place to listen: Frank Drake tuned there in 1960, guessing aliens would too. But the line is not one sharp note: the gas is spread around a rotating galaxy, so Doppler shifts smear it into broad humps of hiss. Point the telescope around: toward the centre or directly away, the gas moves across our view and the line stays one hump. In between, gas at different distances moves at different speeds, and each spiral arm the sight line crosses adds its own hump. Radio astronomers mapped the Milky Way's arms, and its rotation, exactly this way." +
      (o.beacon
        ? " The sharp line is an imagined alien beacon tuned to hydrogen's frequency, on a star moving away from us at 40 km/s: it stands out because nature cannot make a note that narrow."
        : ""),
    options: ["longitude", "beacon"],
    synth(rng, o) {
      const T = 8;
      const out = makeBuffer(T);
      receiverHiss(out, rng, 0.08);
      const { v, w } = hydrogenProfile(o.longitude);
      // Each 10 km/s slice of the line is a band of hiss, as loud as the gas moving at that speed.
      for (let i = 0; i < v.length; i += 2) {
        const strength = (w[i] + (w[i + 1] ?? 0)) / 2;
        if (strength < 0.02) {
          continue;
        }
        const f = HI_PITCH.rest - HI_PITCH.hzPerKms * (v[i] + 2.5);
        addBandNoise(out, rng, 0, T, () => f, f / (10 * HI_PITCH.hzPerKms), () => 0.035 * Math.sqrt(strength));
      }
      if (o.beacon) {
        addTone(out, 0, T, () => HI_PITCH.rest - HI_PITCH.hzPerKms * BEACON_VELOCITY, () => 0.08);
      }
      return finish(out);
    }
  },
  {
    id: "pulsar",
    name: "Pulsars",
    group: "galaxy",
    kind: "natural",
    messenger: "radio",
    where: (o) => `${PULSARS[o.pulsar].label}, a dead star in our galaxy`,
    real: (o) => `Radio pulses, ${(1 / PULSARS[o.pulsar].period).toFixed(PULSARS[o.pulsar].period > 0.2 ? 2 : 0)} a second`,
    heard: "Each pulse becomes a tick, at the real rate",
    about: (o) => `A spinning dead star sweeps a radio beam past us like a lighthouse, once a turn. ${PULSARS[o.pulsar].text}`,
    options: ["pulsar"],
    synth(rng, o) {
      const T = 10;
      const out = makeBuffer(T);
      receiverHiss(out, rng, 0.06);
      const P = PULSARS[o.pulsar].period;
      const decay = Math.min(0.006, P * 0.25);
      // Pulses vary one to the next, and the interstellar gas makes them fade in and out (scintillation).
      const scint = wander(rng, T, 2);
      for (let t = 0.2; t < T - 0.1; t += P) {
        addClick(out, rng, t, (0.4 + 0.6 * nextRandom(rng)) * (0.4 + 0.6 * scint(t)), decay);
      }
      return finish(out);
    }
  },
  {
    id: "voyager-plasma",
    name: "Interstellar space",
    group: "galaxy",
    kind: "natural",
    messenger: "radio",
    where: "Around Voyager 1, beyond the Sun's bubble",
    real: (o) => `Plasma waves at ${(plasmaFrequency(o.density) / 1000).toFixed(1)} kHz: already the pitch of sound`,
    heard: "Played as is: the real pitch",
    about:
      "Voyager 1 left the Sun's bubble in 2012. Its antennas pick up the electrons of interstellar space ringing at their natural frequency, which depends only on how crowded they are: about 0.1 per cubic centimetre gives a faint note near 3 kHz. Now and then a shock from the Sun sets them ringing loudly, and the pitch rises as the gas is squeezed.",
    options: ["density"],
    synth(rng, o) {
      const T = 12;
      const out = makeBuffer(T);
      receiverHiss(out, rng, 0.05);
      const fp = plasmaFrequency(o.density);
      // Drawn about 200 Hz wide at any density, so the note stays recognisably natural.
      const q = fp / 200;
      addBandNoise(out, rng, 0, T, () => fp, q, () => 0.03);
      addBandNoise(out, rng, 4, 7, (t) => fp * (1 + 0.12 * Math.min(1, t / 6)), q, (t) => 0.22 * bump(t, 0, 7));
      return finish(out);
    }
  },
  {
    id: "frb",
    name: "Fast radio burst",
    group: "far",
    kind: "natural",
    messenger: "radio",
    where: (o) => `A galaxy roughly ${frbDistanceGly(o.dm).toFixed(1)} billion light-years away`,
    real: "A flash a few thousandths of a second long, at 400–1500 MHz",
    heard: "Frequencies mapped onto pitches; the sweep is sped up about 7 times, but its shape is real",
    about:
      "A flash of radio from another galaxy, over in a few milliseconds. On the way, electrons in the space between galaxies hold back the lower frequencies, so the high ones arrive first and the burst sweeps downward. The farther it has travelled, the more electrons, and the longer the sweep: astronomers use it to measure the distance.",
    options: ["dm"],
    synth(rng, o) {
      const sweep = frbSweepSeconds(o.dm);
      const T = sweep + 2.5;
      const out = makeBuffer(T);
      receiverHiss(out, rng, 0.06);
      const pitch = (nu: number): number => 300 + ((nu - FRB_BOTTOM) / (FRB_TOP - FRB_BOTTOM)) * 2700;
      const nuAt = (t: number): number => 1 / Math.sqrt(t / (FRB_DELAY * o.dm) + FRB_TOP ** -2);
      addBandNoise(out, rng, 1, sweep, (t) => pitch(nuAt(t)), (f) => Math.min(6, f / 200), (t) => 0.35 * Math.min(1, t / 0.01) * (1 - 0.6 * (t / sweep)));
      return finish(out);
    }
  },
  {
    id: "gw",
    name: "Black holes merging",
    group: "far",
    kind: "natural",
    messenger: "gravity",
    where: (o) => (o.chirpMass < 3 ? "Two neutron stars spiralling together" : "Two black holes spiralling together"),
    real: (o) => `Ripples in space, rising from 30 Hz to about ${Math.round(mergerFrequency(o.chirpMass))} Hz: already the pitch of sound`,
    heard: (o) => (o.gwRaise ? "Raised two octaves so small speakers can play it" : "Played as is: the real pitch"),
    about:
      "Not radio and not sound: ripples in space itself, measured by LIGO's detectors as a stretch far smaller than a proton. As two black holes (or neutron stars) spiral together they orbit faster and faster, so the wave rises in a 'chirp' and stops when they merge. Heavier pairs merge sooner and lower. GW150914, the first ever detected in 2015, had a chirp mass of about 28 Suns.",
    options: ["chirpMass"],
    synth(rng, o) {
      const mc = o.chirpMass;
      const fEnd = mergerFrequency(mc);
      const tau0 = Math.min(timeToMerger(30, mc), 8);
      const tauEnd = timeToMerger(fEnd, mc);
      const len = tau0 - tauEnd;
      const raise = o.gwRaise ? 4 : 1;
      // A short chirp is played three times, so it can be heard.
      const starts = len < 1.5 ? [0.5, 2.2, 3.9] : [0.5];
      const T = starts[starts.length - 1] + len + 1.2;
      const out = makeBuffer(T);
      addNoise(out, rng, 0.004);
      for (const s of starts) {
        const f = (t: number): number => chirpFrequency(Math.max(tauEnd, tau0 - t), mc);
        addTone(out, s, len, (t) => raise * f(t), (t) => 0.25 * (f(t) / fEnd) ** (2 / 3) * Math.min(1, t / 0.3), [0.15]);
        // Black holes ring down, like a struck bell, as the merged hole settles.
        if (mc > 3) {
          addTone(out, s + len, 0.2, () => raise * fEnd * 1.1, (t) => 0.25 * Math.exp(-t / (0.004 * (mc / 28))), [0.15]);
        }
      }
      return finish(out);
    }
  },
  {
    id: "perseus",
    name: "A black hole's sound waves",
    group: "far",
    kind: "natural",
    messenger: "sound",
    where: "The Perseus galaxy cluster, 240 million light-years away",
    real: "Sound waves in hot gas: one wave every 10 million years or so",
    heard: "Raised 57 to 58 octaves (about 10¹⁷ times), as NASA did; this copy imitates their version",
    about:
      "Space is not completely empty around galaxy clusters: it is filled with thin, hot gas, and sound can travel through it. The giant black hole at the centre of Perseus sends out pressure waves that Chandra's X-ray images show as ripples. The note is about 57 octaves below middle C.",
    synth(rng) {
      const T = 12;
      const out = makeBuffer(T);
      const rumble = makeBuffer(T);
      addNoise(rumble, rng, 1);
      lowpass(rumble, 120);
      lowpass(rumble, 120);
      for (let i = 0; i < out.length; i += 1) {
        out[i] += 2 * rumble[i];
      }
      for (const base of [110, 165, 220, 330]) {
        const ph = 2 * Math.PI * nextRandom(rng);
        const level = wander(rng, T, 2);
        addBandNoise(out, rng, 0, T, (t) => base * 2 ** (0.35 * Math.sin((2 * Math.PI * t) / 6 + ph)), 10, (t) => 0.08 * (0.2 + level(t)));
      }
      return finish(out);
    }
  },
  {
    id: "cmb",
    name: "The Big Bang's afterglow",
    group: "far",
    kind: "natural",
    messenger: "radio",
    where: "Every direction at once",
    real: "Microwaves, strongest near 160 GHz",
    heard: "Noise sounds the same at any frequency: it becomes hiss",
    about:
      "Light left over from when the Universe was 380,000 years old, stretched into microwaves by its expansion, and arriving evenly from every direction. In 1964 Arno Penzias and Robert Wilson heard this hiss in their antenna and first blamed pigeon droppings. On an old analogue TV tuned between channels, about 1% of the snow was this.",
    synth(rng) {
      const out = makeBuffer(8);
      addNoise(out, rng, 1);
      highpass(out, 150);
      return finish(out);
    }
  },
  {
    id: "tv",
    name: "TV carrier",
    group: "people",
    kind: "human",
    messenger: "radio",
    where: "Television transmitters",
    real: "One sharp frequency, in the hundreds of MHz",
    heard: "Tuned down to a pitch you can hear; the slow drift is exaggerated",
    about:
      "A TV station puts much of its power into one exact frequency. Nothing natural that we know of makes a note this narrow, which is why SETI searches for exactly this. The slow drift is the Doppler shift from Earth turning.",
    synth(rng) {
      const T = 8;
      const out = makeBuffer(T);
      receiverHiss(out, rng, 0.3);
      addTone(out, 0, T, (t) => 880 + 6 * Math.sin((2 * Math.PI * t) / 8), () => 0.1);
      return finish(out);
    }
  },
  {
    id: "voyager",
    name: "Voyager 1's radio",
    group: "people",
    kind: "human",
    messenger: "radio",
    where: "Voyager 1, about 25 billion km away",
    real: "8.4 GHz, from a transmitter of about 20 watts",
    heard: "Tuned down to a pitch you can hear",
    about:
      "The most distant human transmitter, as a SETI telescope sees it: Breakthrough Listen used it to test its search, and picked it out easily with the Green Bank Telescope. It is no stronger than a light bulb, and buried in hiss, but all its power sits in one sharp note, drifting slowly as Earth turns. That is what makes it stand out.",
    synth(rng) {
      const T = 10;
      const out = makeBuffer(T);
      receiverHiss(out, rng, 0.3);
      addTone(out, 0, T, (t) => 1250 + 4 * t, () => 0.03);
      return finish(out);
    }
  },
  {
    id: "arecibo",
    name: "The Arecibo message",
    group: "people",
    kind: "human",
    messenger: "radio",
    where: "Sent from Arecibo, Puerto Rico, toward the star cluster M13",
    real: "2380 MHz, flipping between two frequencies 10 Hz apart",
    heard: (o) =>
      `The two frequencies tuned down and spread apart, at ${o.areciboFast ? "10 times the real speed" : "the real speed: 10 bits a second, 168 seconds"}`,
    about:
      "On 16 November 1974 the Arecibo telescope sent 1,679 bits toward M13, 25,000 light-years away. 1,679 is 23 × 73, so a receiver could only arrange it one way: as a picture. It shows the numbers 1 to 10, the atoms of life, DNA, a human, the Solar System and the telescope itself. It was more a demonstration than a real attempt at contact.",
    options: ["areciboFast"],
    synth(rng, o) {
      const rate = ARECIBO_BITS_PER_SECOND * (o.areciboFast ? 10 : 1);
      const lead = 0.6;
      const T = lead + ARECIBO_BITS.length / rate + 0.6;
      const out = makeBuffer(T);
      receiverHiss(out, rng, 0.25);
      const bitAt = (t: number): number => ARECIBO_BITS[Math.min(ARECIBO_BITS.length - 1, Math.max(0, Math.floor(t * rate)))];
      addTone(out, lead, T - lead - 0.6, (t) => (bitAt(t) ? 1000 : 800), () => 0.1);
      return finish(out);
    }
  },
  {
    id: "ingenuity",
    name: "Helicopter on Mars",
    group: "people",
    kind: "human",
    messenger: "sound",
    where: "Ingenuity, flying about 80 metres from Perseverance",
    real: "Sound in Mars's air: two rotors spinning 2,537 times a minute",
    heard: "Played as is",
    about:
      "In 2021 Perseverance's microphone recorded Ingenuity, the first aircraft to fly on another world. Its blades pass 84 times a second, a low hum just audible over the Martian wind. Its blades spin about five times faster than a helicopter's on Earth, because the air is so thin.",
    synth(rng) {
      const T = 10;
      const out = makeBuffer(T);
      marsWind(out, rng, 0.6);
      addNoise(out, rng, 0.003);
      // 2,537 rpm × 2 blades / 60 s = 84.6 Hz, with the harmonics a spinning rotor makes.
      addTone(out, 0, T, () => 84.6, (t) => 0.12 * bump(t, 0.5, 9.5), [0.8, 0.6, 0.45, 0.3, 0.2]);
      return finish(out);
    }
  },
  {
    id: "peryton",
    name: "Peryton",
    group: "people",
    kind: "human",
    messenger: "radio",
    where: "The kitchen at Parkes Observatory, Australia",
    real: "Radio near 1.4 GHz, sweeping downward",
    heard: "Slowed and shifted like the fast radio burst",
    about:
      "The staff microwave oven, opened before its timer finished. Its sweep looked enough like a fast radio burst to puzzle astronomers for 17 years, until it was traced in 2015. The buzz is the oven switching on and off with the mains power.",
    quizNote: "It sweeps down like a fast radio burst, but it was a microwave oven.",
    synth(rng) {
      const T = 5;
      const out = makeBuffer(T);
      receiverHiss(out, rng, 0.06);
      const d = 1.3;
      const buzz = (t: number): number => (Math.sin(2 * Math.PI * 50 * t) > 0 ? 1 : 0.15);
      addBandNoise(out, rng, 1, d, (t) => 3000 - (2500 * t) / d, 10, (t) => 0.35 * buzz(t) * bump(t, 0, d) ** 0.3);
      return finish(out);
    }
  },
  {
    id: "blc1",
    name: "BLC1",
    group: "people",
    kind: "human",
    messenger: "radio",
    where: "Seemed to come from Proxima Centauri, the nearest star",
    real: "982.002 MHz: one sharp note, slowly drifting up",
    heard: "Tuned down to a pitch you can hear",
    about:
      "Breakthrough Listen Candidate 1: a narrow, drifting note in 2019 data from Parkes, apparently only when the telescope pointed at Proxima Centauri. It looked just like a transmitter. Careful checks, published in 2021, showed it was interference from human electronics on Earth. SETI's biggest job is ruling out ourselves.",
    quizNote: "It looked like an alien transmitter, but it was interference from electronics on Earth.",
    synth(rng) {
      const T = 10;
      const out = makeBuffer(T);
      receiverHiss(out, rng, 0.3);
      addTone(out, 0, T, (t) => 1100 + 9 * t, (t) => 0.06 * (0.6 + 0.4 * Math.sin(t)));
      return finish(out);
    }
  },
  {
    id: "wow",
    name: "The Wow! signal",
    group: "unknown",
    kind: "unknown",
    messenger: "radio",
    where: "The constellation Sagittarius; never heard again",
    real: "Near 1420 MHz, hydrogen's frequency, in one narrow channel",
    heard: (o) =>
      `Big Ear recorded only how strong it was, so the pitch is invented. The loudness follows the printout, ${o.wowReal ? "at the real 72 seconds" : "sped up to 12 seconds"}.`,
    about:
      "Ohio State's Big Ear telescope, 15 August 1977. A narrow signal rose and fell over 72 seconds, exactly as a source in the sky would drift through the telescope's beam as Earth turned. Jerry Ehman circled it on the printout and wrote 'Wow!'. It has never been heard again, despite many searches, so nobody knows what it was.",
    options: ["wowReal"],
    synth(rng, o) {
      const T = o.wowReal ? 72 : 12;
      const out = makeBuffer(T);
      receiverHiss(out, rng, 0.3);
      const w = T / 6;
      // Loudness ∝ the printed strength, smoothed between the six 12-second readings.
      const strength = (t: number): number => {
        const x = t / w - 0.5;
        const i = Math.max(0, Math.min(4, Math.floor(x)));
        const f = Math.max(0, Math.min(1, x - i));
        return x < 0 ? WOW_VALUES[0] * Math.max(0, 1 + x) : x > 5 ? WOW_VALUES[5] * Math.max(0, 6 - x) : WOW_VALUES[i] + (WOW_VALUES[i + 1] - WOW_VALUES[i]) * f;
      };
      addTone(out, 0, T, () => 1000, (t) => 0.008 * strength(t));
      return finish(out);
    }
  }
];

export function signalById(id: string): SpaceSignal {
  return SIGNALS.find((s) => s.id === id) ?? SIGNALS[0];
}

/** Synthesise a signal, always the same for the same options. */
export function synthesise(s: SpaceSignal, o: SoundOptions): Float32Array {
  return s.synth(createRng(hashId(s.id)), o);
}

function hashId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}
