import { ARECIBO_BITS, ARECIBO_COLS, ARECIBO_PARTS, ARECIBO_ROWS } from "./arecibo";
import { rowOfFrequency, type Search } from "./spectrogram";
import { alongSight, GALAXY, hydrogenAt, lineOfSightVelocity, WOW_CHARS, WOW_VALUES } from "./signals";

export const VIEW_W = 1280;
export const VIEW_H = 720;
/** The waterfall, clear of the controls (left) and the readouts and card (right). */
export const PLOT = { left: 420, right: 900, top: 130, bottom: 560 };
const STRIP = { top: 614, height: 24 };

const INK = "rgba(240, 238, 234, 0.92)";
const MUTED = "rgba(240, 238, 234, 0.6)";
const FAINT = "rgba(240, 238, 234, 0.14)";
const NARROW = "#ffb347";

/** Dark navy through blue and amber to near-white. */
const STOPS: [number, [number, number, number]][] = [
  [0, [8, 12, 24]],
  [0.35, [28, 60, 110]],
  [0.65, [214, 128, 40]],
  [0.85, [255, 214, 120]],
  [1, [255, 250, 232]]
];

function colourAt(x: number): [number, number, number] {
  for (let i = 1; i < STOPS.length; i += 1) {
    if (x <= STOPS[i][0]) {
      const [x0, c0] = STOPS[i - 1];
      const [x1, c1] = STOPS[i];
      const f = (x - x0) / (x1 - x0);
      return [0, 1, 2].map((k) => Math.round(c0[k] + (c1[k] - c0[k]) * f)) as [number, number, number];
    }
  }
  return STOPS[STOPS.length - 1][1];
}

const LUT: [number, number, number][] = Array.from({ length: 256 }, (_, i) => colourAt(i / 255));

/** Paint the waterfall into an offscreen canvas, one pixel per frame and row. */
export function waterfallCanvas(img: Uint8Array, frames: number, rows: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = frames;
  c.height = rows;
  const ctx = c.getContext("2d");
  if (!ctx) {
    return c;
  }
  const data = ctx.createImageData(frames, rows);
  for (let f = 0; f < frames; f += 1) {
    for (let r = 0; r < rows; r += 1) {
      const [R, G, B] = LUT[img[f * rows + r]];
      const p = (r * frames + f) * 4;
      data.data[p] = R;
      data.data[p + 1] = G;
      data.data[p + 2] = B;
      data.data[p + 3] = 255;
    }
  }
  ctx.putImageData(data, 0, 0);
  return c;
}

export type SceneView = {
  title: string;
  titleColour: string;
  subtitle: string;
  waterfall: HTMLCanvasElement | null;
  duration: number;
  /** Seconds played so far; the picture is revealed up to `revealed`. */
  playhead: number | null;
  revealed: number;
  search: Search | null;
  /** Why there is no search: the signal is not radio. */
  searchNote: string | null;
  hint: string | null;
};

function fmtHz(f: number): string {
  return f >= 1000 ? `${f / 1000} kHz` : `${f} Hz`;
}

export function renderScene(ctx: CanvasRenderingContext2D, v: SceneView): void {
  ctx.fillStyle = "#070a14";
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  const { left, right, top, bottom } = PLOT;
  const w = right - left;
  const h = bottom - top;

  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.font = "700 22px system-ui, sans-serif";
  ctx.fillStyle = v.titleColour;
  ctx.fillText(v.title, left, 96);
  ctx.font = "500 13px system-ui, sans-serif";
  ctx.fillStyle = MUTED;
  ctx.fillText(v.subtitle, left, 117);

  // The plot.
  ctx.fillStyle = "#080c18";
  ctx.fillRect(left, top, w, h);
  if (v.waterfall && v.revealed > 0) {
    const frac = Math.min(1, v.revealed / v.duration);
    const sw = v.waterfall.width * frac;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(v.waterfall, 0, 0, sw, v.waterfall.height, left, top, w * frac, h);
  }
  // Pitch gridlines and labels.
  ctx.font = "500 12px system-ui, sans-serif";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (const f of [50, 100, 200, 500, 1000, 2000, 5000]) {
    const y = top + rowOfFrequency(f, h);
    ctx.strokeStyle = FAINT;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
    ctx.fillStyle = MUTED;
    ctx.fillText(fmtHz(f), left - 8, y);
  }
  ctx.save();
  ctx.translate(left - 58, (top + bottom) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = "center";
  ctx.fillStyle = INK;
  ctx.font = "600 13px system-ui, sans-serif";
  ctx.fillText("Pitch you hear (higher ↑)", 0, 0);
  ctx.restore();

  // Time ticks.
  const step = v.duration > 100 ? 20 : v.duration > 40 ? 10 : v.duration > 15 ? 5 : v.duration > 6 ? 2 : 1;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  for (let t = 0; t <= v.duration + 1e-6; t += step) {
    const x = left + (t / v.duration) * w;
    ctx.strokeStyle = FAINT;
    ctx.beginPath();
    ctx.moveTo(x, bottom);
    ctx.lineTo(x, bottom + 5);
    ctx.stroke();
    ctx.fillStyle = MUTED;
    ctx.fillText(`${t} s`, x, bottom + 8);
  }
  ctx.fillStyle = INK;
  ctx.font = "600 13px system-ui, sans-serif";
  ctx.fillText("Time →", (left + right) / 2, bottom + 26);

  ctx.strokeStyle = "rgba(240, 238, 234, 0.3)";
  ctx.strokeRect(left + 0.5, top + 0.5, w - 1, h - 1);

  if (v.playhead !== null) {
    const x = left + Math.min(1, v.playhead / v.duration) * w;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.stroke();
  }

  if (v.hint) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "600 16px system-ui, sans-serif";
    ctx.fillStyle = MUTED;
    ctx.fillText(v.hint, (left + right) / 2, (top + bottom) / 2);
  }

  // The narrow-note search, along the same time axis.
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.font = "600 13px system-ui, sans-serif";
  ctx.fillStyle = INK;
  ctx.fillText("SETI search for sharp notes", left, STRIP.top - 8);
  ctx.fillStyle = "rgba(240, 238, 234, 0.06)";
  ctx.fillRect(left, STRIP.top, w, STRIP.height);
  if (v.searchNote) {
    ctx.font = "500 12px system-ui, sans-serif";
    ctx.fillStyle = MUTED;
    ctx.textBaseline = "middle";
    ctx.fillText(v.searchNote, left + 10, STRIP.top + STRIP.height / 2);
  } else if (v.search) {
    for (const b of v.search.blocks) {
      if (b.from > v.revealed) {
        break;
      }
      const x0 = left + (Math.max(0, b.from) / v.duration) * w;
      const x1 = left + (Math.min(v.revealed, b.to, v.duration) / v.duration) * w;
      if (x1 <= x0) {
        continue;
      }
      ctx.fillStyle = b.verdict === "narrow" ? NARROW : b.verdict === "broad" ? "rgba(95, 211, 189, 0.35)" : "rgba(240, 238, 234, 0.1)";
      ctx.fillRect(x0 + 0.5, STRIP.top + 3, Math.max(1, x1 - x0 - 1), STRIP.height - 6);
    }
  }
  // Key.
  ctx.font = "500 12px system-ui, sans-serif";
  ctx.textBaseline = "middle";
  const ky = STRIP.top + STRIP.height + 20;
  const keys: [string, string][] = [
    [NARROW, "sharp note: technology?"],
    ["rgba(95, 211, 189, 0.6)", "spread out: natural"],
    ["rgba(240, 238, 234, 0.25)", "no note stands out"]
  ];
  let kx = left;
  for (const [c, label] of keys) {
    ctx.fillStyle = c;
    ctx.fillRect(kx, ky - 5, 14, 10);
    ctx.fillStyle = MUTED;
    ctx.fillText(label, kx + 20, ky);
    kx += 26 + ctx.measureText(label).width + 18;
  }
}

// ─── Inset pictures ─────────────────────────────────────────────────────────

export const INSET_W = 250;
export const INSET_H = 230;

/** Big Ear's printout, with the reading now being played lit up. */
export function drawWow(ctx: CanvasRenderingContext2D, lit: number | null): void {
  ctx.clearRect(0, 0, INSET_W, INSET_H);
  const n = WOW_VALUES.length;
  const x0 = 20;
  const colW = (INSET_W - 40) / n;
  const base = 160;
  ctx.font = "500 11px system-ui, sans-serif";
  ctx.textAlign = "center";
  for (let i = 0; i < n; i += 1) {
    const hgt = (WOW_VALUES[i] / 30) * 120;
    const on = lit === i;
    ctx.fillStyle = on ? "#b9a3ff" : "rgba(185, 163, 255, 0.4)";
    ctx.fillRect(x0 + i * colW + 6, base - hgt, colW - 12, hgt);
    ctx.fillStyle = MUTED;
    ctx.fillText(String(WOW_VALUES[i]), x0 + (i + 0.5) * colW, base - hgt - 8);
    ctx.font = "600 26px ui-monospace, Menlo, monospace";
    ctx.fillStyle = on ? "#b9a3ff" : MUTED;
    ctx.fillText(WOW_CHARS[i], x0 + (i + 0.5) * colW, base + 30);
    ctx.font = "500 11px system-ui, sans-serif";
  }
  ctx.strokeStyle = FAINT;
  ctx.beginPath();
  ctx.moveTo(x0, base + 0.5);
  ctx.lineTo(INSET_W - 20, base + 0.5);
  ctx.stroke();
  ctx.fillStyle = MUTED;
  ctx.fillText("Strength in 12-second steps: digits, then A = 10 … U = 30", INSET_W / 2, INSET_H - 12);
}

/** The Arecibo picture, filling in bit by bit as it is "received". */
export function drawArecibo(ctx: CanvasRenderingContext2D, received: number): void {
  ctx.clearRect(0, 0, INSET_W, INSET_H);
  const cell = 3;
  const gx = 6;
  const gy = 4;
  ctx.fillStyle = "rgba(240, 238, 234, 0.05)";
  ctx.fillRect(gx - 2, gy - 2, ARECIBO_COLS * cell + 4, ARECIBO_ROWS * cell + 4);
  const n = Math.max(0, Math.min(ARECIBO_BITS.length, Math.floor(received)));
  for (let i = 0; i < n; i += 1) {
    if (ARECIBO_BITS[i]) {
      const r = Math.floor(i / ARECIBO_COLS);
      const c = i % ARECIBO_COLS;
      ctx.fillStyle = r >= 61 ? "#b9a3ff" : r >= 56 ? "#ffd36b" : r >= 46 && r <= 54 && c < 15 && c > 4 ? "#ff8f86" : r >= 31 ? "#6fb5ff" : r >= 11 ? "#6fe39a" : "#f0eeea";
      ctx.fillRect(gx + c * cell, gy + r * cell, cell, cell);
    }
  }
  // Labels for the parts already received.
  ctx.font = "500 11px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const rowsIn = n / ARECIBO_COLS;
  for (const p of ARECIBO_PARTS) {
    if (rowsIn < p.from + 1) {
      break;
    }
    const y = gy + ((p.from + p.to + 1) / 2) * cell;
    ctx.fillStyle = MUTED;
    ctx.fillText(p.text, gx + ARECIBO_COLS * cell + 10, y);
  }
  ctx.fillStyle = INK;
  ctx.textAlign = "right";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(`${n.toLocaleString("en-US")} of 1,679 bits`, INSET_W - 6, INSET_H - 6);
}

/**
 * A pulsar seen side on: it spins about the vertical axis, while its two beams come out along a
 * tilted magnetic axis and sweep round in cones. We sit in the direction the upper beam passes
 * once a turn, so we see one flash (one tick) per turn; the lower beam never points our way.
 * `phase` is the fraction of a turn since the upper beam last pointed at us.
 */
export function drawPulsar(ctx: CanvasRenderingContext2D, phase: number, flash: number, slowed: number): void {
  ctx.clearRect(0, 0, INSET_W, INSET_H);
  const cx = INSET_W / 2 - 20;
  const cy = INSET_H / 2 - 4;
  const tilt = Math.PI / 4; // magnetic axis 45° from the spin axis
  const len = 95;
  // Spin axis.
  ctx.strokeStyle = "rgba(240, 238, 234, 0.3)";
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx, cy - 100);
  ctx.lineTo(cx, cy + 100);
  ctx.stroke();
  ctx.setLineDash([]);
  // Us: in the direction the upper beam points at phase 0.
  const ex = cx + Math.sin(tilt) * (len + 12);
  const ey = cy - Math.cos(tilt) * (len + 12);
  const phi = 2 * Math.PI * phase;
  const beams: { x: number; y: number; z: number }[] = [
    { x: Math.sin(tilt) * Math.cos(phi), y: Math.cos(tilt), z: Math.sin(tilt) * Math.sin(phi) },
    { x: -Math.sin(tilt) * Math.cos(phi), y: -Math.cos(tilt), z: -Math.sin(tilt) * Math.sin(phi) }
  ];
  // Draw the beam pointing away from us (z < 0) first, so the nearer one sits on top.
  for (const b of [...beams].sort((a, c) => a.z - c.z)) {
    const bx = cx + b.x * len;
    const by = cy - b.y * len;
    const a = Math.atan2(by - cy, bx - cx);
    const reach = Math.hypot(bx - cx, by - cy);
    const alpha = b.z >= 0 ? 0.6 : 0.3;
    const g = ctx.createLinearGradient(cx, cy, bx, by);
    g.addColorStop(0, `rgba(140, 200, 255, ${alpha})`);
    g.addColorStop(1, "rgba(140, 200, 255, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, reach, a - 0.14, a + 0.14);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = `rgba(255, 255, 255, ${0.7 + 0.3 * flash})`;
  ctx.beginPath();
  ctx.arc(cx, cy, 6, 0, Math.PI * 2);
  ctx.fill();
  // Us, lighting up as the beam sweeps past.
  if (flash > 0) {
    ctx.fillStyle = `rgba(140, 200, 255, ${0.5 * flash})`;
    ctx.beginPath();
    ctx.arc(ex, ey, 6 + 8 * flash, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "#6fb5ff";
  ctx.beginPath();
  ctx.arc(ex, ey, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = "500 11px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = INK;
  ctx.fillText("us", ex + 9, ey);
  ctx.fillStyle = MUTED;
  ctx.fillText("spin axis", cx - 58, cy - 92);
  ctx.textAlign = "center";
  ctx.fillText("Only one beam sweeps past us: one tick a turn", INSET_W / 2, INSET_H - 18);
  ctx.fillText(slowed > 1 ? `Drawn ${slowed.toLocaleString("en-US")}× slower than it spins` : "Drawn at the real speed", INSET_W / 2, INSET_H - 5);
}

// ─── The hydrogen map ───────────────────────────────────────────────────────

const MAP_KPC = 6.2; // pixels per kiloparsec
const MAP_CX = INSET_W / 2;
const MAP_CY = 100;
let galaxyImage: HTMLCanvasElement | null = null;

/** The model's hydrogen, seen from above, painted once. */
function galaxyPicture(): HTMLCanvasElement {
  if (galaxyImage) {
    return galaxyImage;
  }
  const c = document.createElement("canvas");
  c.width = INSET_W;
  c.height = INSET_H;
  const ctx = c.getContext("2d");
  if (ctx) {
    const img = ctx.createImageData(INSET_W, INSET_H);
    for (let py = 0; py < INSET_H; py += 1) {
      for (let px = 0; px < INSET_W; px += 1) {
        const n = hydrogenAt((px - MAP_CX) / MAP_KPC, (py - MAP_CY) / MAP_KPC);
        const a = Math.min(1, n / 2.2);
        const p = (py * INSET_W + px) * 4;
        img.data[p] = 120;
        img.data[p + 1] = 170;
        img.data[p + 2] = 255;
        img.data[p + 3] = Math.round(150 * a);
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  galaxyImage = c;
  return c;
}

/** The Milky Way from above, the Sun, and the telescope's line of sight coloured by the gas's motion. */
export function drawHydrogenMap(ctx: CanvasRenderingContext2D, lDeg: number): void {
  ctx.clearRect(0, 0, INSET_W, INSET_H);
  ctx.drawImage(galaxyPicture(), 0, 0, INSET_W, INSET_H);
  const toPx = (p: { x: number; y: number }): [number, number] => [MAP_CX + p.x * MAP_KPC, MAP_CY + p.y * MAP_KPC];
  // The galaxy turns; its centre.
  ctx.fillStyle = "rgba(255, 220, 150, 0.9)";
  ctx.beginPath();
  ctx.arc(MAP_CX, MAP_CY, 3, 0, Math.PI * 2);
  ctx.fill();
  // The line of sight: blue where gas comes toward us (higher pitch), red where it moves away.
  for (let d = 0.2; d < 24; d += 0.25) {
    const p = alongSight(lDeg, d);
    const [x, y] = toPx(p);
    if (x < 0 || x > INSET_W || y < 0 || y > INSET_H - 26) {
      break;
    }
    const v = lineOfSightVelocity(lDeg, d);
    const t = Math.max(-1, Math.min(1, v / 120));
    const n = hydrogenAt(p.x, p.y);
    ctx.fillStyle = t >= 0 ? `rgba(255, ${Math.round(220 - 140 * t)}, ${Math.round(200 - 160 * t)}, 0.95)` : `rgba(${Math.round(220 + 140 * t)}, ${Math.round(220 + 30 * -t)}, 255, 0.95)`;
    ctx.beginPath();
    ctx.arc(x, y, 1.2 + Math.min(2.2, n), 0, Math.PI * 2);
    ctx.fill();
  }
  const [sx, sy] = toPx({ x: 0, y: GALAXY.sunR });
  ctx.fillStyle = "#ffd36b";
  ctx.beginPath();
  ctx.arc(sx, sy, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = "500 11px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = INK;
  ctx.fillText("Sun", sx + 7, sy + 1);
  ctx.fillStyle = MUTED;
  ctx.fillText("centre", MAP_CX + 6, MAP_CY);
  ctx.textAlign = "center";
  ctx.fillStyle = MUTED;
  ctx.fillText("Blue: toward us (higher) · Red: away", INSET_W / 2, INSET_H - 6);
}
