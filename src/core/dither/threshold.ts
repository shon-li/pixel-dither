import { createRgbaImage, type FloatImage, type RgbaImage } from '../image.ts';
import { lowerLevel, nearestColor, type ColorPalette, type LevelPalette, type Palette } from '../palette.ts';
import { BLUE_NOISE_RANKS, BLUE_NOISE_SIZE } from './bluenoise64.ts';
import { writeColor, writeLevel } from './output.ts';

/** A tileable threshold map with values in (0, 1). */
export interface ThresholdMap {
  size: number;
  values: Float32Array;
}

export function rankMapToThresholds(ranks: Uint16Array, size: number): ThresholdMap {
  const n = size * size;
  const values = new Float32Array(n);
  for (let i = 0; i < n; i++) values[i] = (ranks[i] + 0.5) / n;
  return { size, values };
}

export const BLUE_NOISE: ThresholdMap = rankMapToThresholds(BLUE_NOISE_RANKS, BLUE_NOISE_SIZE);

export interface ThresholdOptions {
  /** 0 … 1: how far thresholds spread around 0.5. 0 = plain posterize. */
  strength: number;
  /** Use a differently shifted copy of the map for each RGB channel (level palettes only). */
  perChannel: boolean;
}

/**
 * Ordered (threshold-map) dithering, used by both blue noise and Bayer.
 * Level palettes are dithered per channel; colour palettes use Knoll's pattern method.
 */
export function thresholdDither(src: FloatImage, palette: Palette, map: ThresholdMap, opts: ThresholdOptions): RgbaImage {
  const strength = Math.max(0, Math.min(1, opts.strength));
  return palette.type === 'levels'
    ? thresholdLevels(src, palette, map, strength, opts.perChannel)
    : thresholdColors(src, palette, map, strength);
}

// Tile offsets for the G and B channels; shifted copies of blue noise are nearly uncorrelated.
const CHANNEL_OFFSETS: [number, number][] = [
  [0, 0],
  [17, 41],
  [43, 23],
];

/**
 * For each channel the value is placed between its two neighbouring levels and
 * rounded up when its position in that bracket exceeds the map's threshold,
 * which preserves the local mean.
 */
function thresholdLevels(src: FloatImage, palette: LevelPalette, map: ThresholdMap, strength: number, perChannel: boolean): RgbaImage {
  const { width: w, height: h, channels: ch } = src;
  const out = createRgbaImage(w, h);
  const s = src.data;
  const levels = palette.levels;
  const size = map.size;
  const t = map.values;
  const idx = new Uint8Array(3);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      for (let c = 0; c < ch; c++) {
        const off = perChannel ? CHANNEL_OFFSETS[c] : CHANNEL_OFFSETS[0];
        const tx = (x + off[0]) % size;
        const ty = (y + off[1]) % size;
        const threshold = 0.5 + (t[ty * size + tx] - 0.5) * strength;
        const v = s[p * ch + c];
        const i = lowerLevel(palette, v);
        const lo = levels[i];
        const frac = (v - lo) / (levels[i + 1] - lo);
        idx[c] = frac > threshold ? i + 1 : i;
      }
      writeLevel(out, p, ch, palette, idx);
    }
  }
  return out;
}

/** Number of candidate colours per pixel in Knoll's method. */
const KNOLL_CANDIDATES = 16;

/**
 * Thomas Knoll's pattern dithering for arbitrary palettes: build a list of candidate
 * colours whose average approximates the pixel (by repeatedly choosing the nearest
 * colour to pixel + accumulated error), sort them by luminance, and let the
 * threshold pick one. `strength` scales the error, so 0 gives plain nearest colour.
 */
function thresholdColors(src: FloatImage, palette: ColorPalette, map: ThresholdMap, strength: number): RgbaImage {
  if (src.channels !== 3) throw new Error('Colour palettes need an RGB working image');
  const { width: w, height: h } = src;
  const out = createRgbaImage(w, h);
  const s = src.data;
  const pw = palette.working;
  const luma = palette.luma;
  const size = map.size;
  const t = map.values;
  const cand = new Uint16Array(KNOLL_CANDIDATES);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const r = s[p * 3];
      const g = s[p * 3 + 1];
      const b = s[p * 3 + 2];
      let er = 0;
      let eg = 0;
      let eb = 0;
      for (let k = 0; k < KNOLL_CANDIDATES; k++) {
        const ci = nearestColor(palette, r + er * strength, g + eg * strength, b + eb * strength);
        // Insertion sort by luminance as we go.
        let j = k;
        while (j > 0 && luma[cand[j - 1]] > luma[ci]) {
          cand[j] = cand[j - 1];
          j--;
        }
        cand[j] = ci;
        er += r - pw[ci * 3];
        eg += g - pw[ci * 3 + 1];
        eb += b - pw[ci * 3 + 2];
      }
      const th = t[(y % size) * size + (x % size)];
      writeColor(out, p, palette, cand[Math.min(KNOLL_CANDIDATES - 1, (th * KNOLL_CANDIDATES) | 0)]);
    }
  }
  return out;
}
