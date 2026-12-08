import { createRgbaImage, type FloatImage, type RgbaImage } from '../image.ts';
import { nearestColor, nearestLevel, type ColorPalette, type LevelPalette, type Palette } from '../palette.ts';
import { KERNELS, type KernelId, type KernelTap } from './kernels.ts';
import { writeColor, writeLevel } from './output.ts';

export interface ErrorDiffusionOptions {
  kernel: KernelId;
  /** Alternate scan direction on every row to avoid directional "worm" artefacts. */
  serpentine: boolean;
  /** 0 … 1: fraction of the quantisation error that is diffused. 0 = plain posterize. */
  strength: number;
  /**
   * Clamp each pixel (value + incoming error) to [0, 1] before quantising, so error
   * can't pile up past what the palette can show. Reduces smearing near hard edges.
   */
  clampError: boolean;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Error-diffusion dithering of a working-space image to a palette.
 * The input image is not modified.
 */
export function errorDiffusion(src: FloatImage, palette: Palette, opts: ErrorDiffusionOptions): RgbaImage {
  const taps = KERNELS[opts.kernel].taps;
  const strength = Math.max(0, Math.min(1, opts.strength));
  return palette.type === 'levels'
    ? diffuseLevels(src, palette, taps, strength, opts)
    : diffuseColors(src, palette, taps, strength, opts);
}

/** Spread `err` (one value per channel) from (x, y) to the kernel's neighbours. */
function spread(buf: Float32Array, w: number, h: number, ch: number, x: number, y: number, dir: number, taps: KernelTap[], c: number, err: number) {
  for (let t = 0; t < taps.length; t++) {
    const tap = taps[t];
    const nx = x + tap.dx * dir;
    const ny = y + tap.dy;
    if (nx < 0 || nx >= w || ny >= h) continue;
    buf[(ny * w + nx) * ch + c] += err * tap.w;
  }
}

/** Per-channel diffusion against evenly spaced levels. */
function diffuseLevels(src: FloatImage, palette: LevelPalette, taps: KernelTap[], strength: number, opts: ErrorDiffusionOptions): RgbaImage {
  const { width: w, height: h, channels: ch } = src;
  const buf = Float32Array.from(src.data);
  const out = createRgbaImage(w, h);
  const levels = palette.levels;
  const idx = new Uint8Array(3);

  for (let y = 0; y < h; y++) {
    const reverse = opts.serpentine && (y & 1) === 1;
    const dir = reverse ? -1 : 1;
    for (let step = 0; step < w; step++) {
      const x = reverse ? w - 1 - step : step;
      const p = y * w + x;
      for (let c = 0; c < ch; c++) {
        let v = buf[p * ch + c];
        if (opts.clampError) v = clamp01(v);
        const li = nearestLevel(palette, v);
        idx[c] = li;
        const err = (v - levels[li]) * strength;
        if (err !== 0) spread(buf, w, h, ch, x, y, dir, taps, c, err);
      }
      writeLevel(out, p, ch, palette, idx);
    }
  }
  return out;
}

/** Whole-colour diffusion against an arbitrary palette (nearest colour in OKLab). */
function diffuseColors(src: FloatImage, palette: ColorPalette, taps: KernelTap[], strength: number, opts: ErrorDiffusionOptions): RgbaImage {
  if (src.channels !== 3) throw new Error('Colour palettes need an RGB working image');
  const { width: w, height: h } = src;
  const buf = Float32Array.from(src.data);
  const out = createRgbaImage(w, h);
  const pw = palette.working;

  for (let y = 0; y < h; y++) {
    const reverse = opts.serpentine && (y & 1) === 1;
    const dir = reverse ? -1 : 1;
    for (let step = 0; step < w; step++) {
      const x = reverse ? w - 1 - step : step;
      const p = y * w + x;
      let r = buf[p * 3];
      let g = buf[p * 3 + 1];
      let b = buf[p * 3 + 2];
      if (opts.clampError) {
        r = clamp01(r);
        g = clamp01(g);
        b = clamp01(b);
      }
      const ci = nearestColor(palette, r, g, b);
      writeColor(out, p, palette, ci);
      if (strength === 0) continue;
      spread(buf, w, h, 3, x, y, dir, taps, 0, (r - pw[ci * 3]) * strength);
      spread(buf, w, h, 3, x, y, dir, taps, 1, (g - pw[ci * 3 + 1]) * strength);
      spread(buf, w, h, 3, x, y, dir, taps, 2, (b - pw[ci * 3 + 2]) * strength);
    }
  }
  return out;
}
