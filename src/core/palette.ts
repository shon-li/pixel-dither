import { decodeFast, encodeFast, linearToOklab, luminance, srgbToLinear, type Vec3 } from './color.ts';

export type PaletteKind = 'bw' | 'gray' | 'rgb' | 'custom' | 'adaptive';

export type PaletteSpec =
  | { kind: 'bw' | 'gray' | 'rgb'; /** Levels per channel. Ignored for 'bw' (always 2). */ levels: number }
  | { kind: 'custom'; /** Colours as 8-bit sRGB triples. */ colors: [number, number, number][] }
  | { kind: 'adaptive'; /** Number of colours to pick from the image. */ count: number };

/**
 * A palette made of evenly spaced levels (in sRGB) on each channel.
 * `mono` palettes dither a single luminance channel and output gray.
 */
export interface LevelPalette {
  type: 'levels';
  mono: boolean;
  /** Level values in the working space, ascending. */
  levels: Float32Array;
  /** The same levels as 8-bit sRGB output values. */
  levelsU8: Uint8Array;
  /** Bucket → lowest level index whose bracket may contain values in that bucket. */
  lut: Uint8Array;
}

/** An arbitrary list of colours, matched by distance in OKLab. */
export interface ColorPalette {
  type: 'colors';
  mono: false;
  size: number;
  /** Colours in the dithering working space (linear or sRGB), 3 per colour. */
  working: Float32Array;
  /** Colours in OKLab, 3 per colour. */
  lab: Float32Array;
  /** Colours as 8-bit sRGB, 3 per colour. */
  u8: Uint8Array;
  /** Linear-light luminance of each colour (for ordering candidates). */
  luma: Float32Array;
  /** Whether `working` values are linear light. */
  linearLight: boolean;
  /**
   * Nearest-colour lookup cache on a 64³ grid of sRGB-encoded colours, filled lazily
   * (−1 = not yet computed). Each cell stores the nearest colour to its grid point,
   * so results don't depend on query order. The grid is in sRGB, not linear light,
   * so dark colours get as many cells as light ones.
   */
  cache: Int16Array;
}

export type Palette = LevelPalette | ColorPalette;

export const MAX_CUSTOM_COLORS = 256;

const LUT_BUCKETS = 1024;
/** Cells per channel in the nearest-colour cache. */
const GRID = 64;

/** Palettes whose colours don't depend on the image. */
export type FixedPaletteSpec = Exclude<PaletteSpec, { kind: 'adaptive' }>;

/** Build a fixed palette. Adaptive palettes depend on the image: see `resolvePalette` in pipeline.ts. */
export function buildPalette(spec: FixedPaletteSpec, linearLight: boolean): Palette {
  if (spec.kind === 'custom') return buildColorPalette(spec.colors, linearLight);
  const k = spec.kind === 'bw' ? 2 : Math.max(2, Math.min(256, Math.round(spec.levels)));
  const levels = new Float32Array(k);
  const levelsU8 = new Uint8Array(k);
  for (let i = 0; i < k; i++) {
    const u8 = Math.round((i * 255) / (k - 1));
    levelsU8[i] = u8;
    levels[i] = linearLight ? srgbToLinear(u8 / 255) : u8 / 255;
  }
  const lut = new Uint8Array(LUT_BUCKETS + 1);
  let idx = 0;
  for (let b = 0; b <= LUT_BUCKETS; b++) {
    const v = b / LUT_BUCKETS;
    while (idx < k - 2 && levels[idx + 1] <= v) idx++;
    lut[b] = idx;
  }
  return { type: 'levels', mono: spec.kind !== 'rgb', levels, levelsU8, lut };
}

export function buildColorPalette(colors: [number, number, number][], linearLight: boolean): ColorPalette {
  const list = colors.length ? colors.slice(0, MAX_CUSTOM_COLORS) : ([[0, 0, 0], [255, 255, 255]] as [number, number, number][]);
  const n = list.length;
  const working = new Float32Array(n * 3);
  const lab = new Float32Array(n * 3);
  const u8 = new Uint8Array(n * 3);
  const luma = new Float32Array(n);
  const tmp: Vec3 = [0, 0, 0];
  list.forEach(([r, g, b], i) => {
    const lr = srgbToLinear(r / 255);
    const lg = srgbToLinear(g / 255);
    const lb = srgbToLinear(b / 255);
    u8.set([r, g, b], i * 3);
    working.set(linearLight ? [lr, lg, lb] : [r / 255, g / 255, b / 255], i * 3);
    lab.set(linearToOklab(lr, lg, lb, tmp), i * 3);
    luma[i] = luminance(lr, lg, lb);
  });
  const cache = new Int16Array(GRID * GRID * GRID).fill(-1);
  return { type: 'colors', mono: false, size: n, working, lab, u8, luma, linearLight, cache };
}

/**
 * Index i of the bracket [levels[i], levels[i+1]] containing v
 * (v is clamped to [0, 1]; always 0 ≤ i ≤ k − 2).
 */
export function lowerLevel(p: LevelPalette, v: number): number {
  const k = p.levels.length;
  if (v <= 0) return 0;
  if (v >= 1) return k - 2;
  let i = p.lut[(v * LUT_BUCKETS) | 0];
  while (i < k - 2 && p.levels[i + 1] <= v) i++;
  return i;
}

/** Index of the level nearest to v in the working space. */
export function nearestLevel(p: LevelPalette, v: number): number {
  const i = lowerLevel(p, v);
  const lo = p.levels[i];
  const hi = p.levels[i + 1];
  return v - lo > hi - v ? i + 1 : i;
}

const labTmp: Vec3 = [0, 0, 0];
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Index of the palette colour perceptually nearest (OKLab) to a linear-light colour. Exact, uncached. */
export function nearestColorExact(p: ColorPalette, lr: number, lg: number, lb: number): number {
  linearToOklab(lr, lg, lb, labTmp);
  const [L, A, B] = labTmp;
  const lab = p.lab;
  let best = 0;
  let bestD = Infinity;
  for (let i = 0, o = 0; i < p.size; i++, o += 3) {
    const dl = lab[o] - L;
    const da = lab[o + 1] - A;
    const db = lab[o + 2] - B;
    const d = dl * dl + da * da + db * db;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/**
 * Index of the palette colour perceptually nearest (OKLab) to a working-space colour.
 * Values are clamped to [0, 1] and snapped to the cache grid (within ½ step of 1/63 in sRGB).
 */
export function nearestColor(p: ColorPalette, r: number, g: number, b: number): number {
  r = clamp01(r);
  g = clamp01(g);
  b = clamp01(b);
  if (p.linearLight) {
    r = encodeFast(r);
    g = encodeFast(g);
    b = encodeFast(b);
  }
  const m = GRID - 1;
  const ri = (r * m + 0.5) | 0;
  const gi = (g * m + 0.5) | 0;
  const bi = (b * m + 0.5) | 0;
  const key = (ri * GRID + gi) * GRID + bi;
  let idx = p.cache[key];
  if (idx < 0) {
    idx = nearestColorExact(p, decodeFast(ri / m), decodeFast(gi / m), decodeFast(bi / m));
    p.cache[key] = idx;
  }
  return idx;
}

export interface ParsedPalette {
  colors: [number, number, number][];
  /** Tokens that couldn't be read as colours. */
  invalid: string[];
}

/**
 * Parse a list of hex colours separated by spaces, commas, semicolons or newlines.
 * Accepts #rgb, #rrggbb, with or without '#'. Duplicates are dropped.
 */
export function parseHexPalette(text: string): ParsedPalette {
  const colors: [number, number, number][] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/[\s,;]+/)) {
    const token = raw.trim();
    if (!token) continue;
    let hex = token.replace(/^#/, '').toLowerCase();
    if (/^[0-9a-f]{3}$/.test(hex)) hex = hex.replace(/./g, (c) => c + c);
    if (!/^[0-9a-f]{6}$/.test(hex)) {
      invalid.push(token);
      continue;
    }
    if (seen.has(hex)) continue;
    seen.add(hex);
    colors.push([parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)]);
  }
  return { colors, invalid };
}

/**
 * Parse the contents of a palette file: GIMP .gpl, Paint.NET .txt (AARRGGBB with ';'
 * comments) or a plain list of hex colours (.hex, as exported by Lospec).
 */
export function parsePaletteText(text: string): ParsedPalette {
  const lines = text.split(/\r?\n/);
  if (/^\s*GIMP Palette/i.test(text)) {
    const colors: [number, number, number][] = [];
    const invalid: string[] = [];
    const seen = new Set<string>();
    for (const raw of lines.slice(1)) {
      const line = raw.trim();
      if (!line || line.startsWith('#') || /^(Name|Columns):/i.test(line)) continue;
      const m = line.match(/^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})\b/);
      if (!m) {
        invalid.push(line);
        continue;
      }
      const c = [Number(m[1]), Number(m[2]), Number(m[3])] as [number, number, number];
      if (c.some((v) => v > 255)) {
        invalid.push(line);
        continue;
      }
      const key = c.join(',');
      if (!seen.has(key)) {
        seen.add(key);
        colors.push(c);
      }
    }
    return { colors, invalid };
  }
  // Paint.NET and hex lists: drop ';' comment lines and the alpha byte of AARRGGBB.
  const body = lines
    .filter((l) => !l.trim().startsWith(';'))
    .join('\n')
    .replace(/(^|[\s,;])#?[0-9a-f]{2}([0-9a-f]{6})(?=$|[\s,;])/gim, '$1$2');
  return parseHexPalette(body);
}

/** Format colours as a space-separated hex list. */
export function formatHexPalette(colors: [number, number, number][]): string {
  return colors.map((c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('')).join(' ');
}
