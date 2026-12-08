import { decodeFast, encodeFast, linearToOklab, luminance, oklabToLinear, type Vec3 } from './color.ts';
import { createFloatImage, type FloatImage } from './image.ts';

export interface Adjustments {
  /** −1 … 1, 0 = unchanged. Added to sRGB values (×0.5). */
  brightness: number;
  /** −1 … 1, 0 = unchanged. Contrast factor is 4^contrast around mid-grey. */
  contrast: number;
  /** 0.2 … 5, 1 = unchanged. Higher brightens mid-tones. */
  gamma: number;
  /** 0 … 2, 1 = unchanged, 0 = grayscale. Scales OKLab chroma. */
  saturation: number;
}

export const NEUTRAL_ADJUSTMENTS: Adjustments = { brightness: 0, contrast: 0, gamma: 1, saturation: 1 };

export interface WorkingSpaceOptions {
  /** Produce a single luminance channel instead of RGB. */
  mono: boolean;
  /** Output linear-light values; otherwise sRGB-encoded values. */
  linearLight: boolean;
}

const inGamut = (c: Vec3) =>
  c[0] >= -1e-6 && c[0] <= 1 + 1e-6 && c[1] >= -1e-6 && c[1] <= 1 + 1e-6 && c[2] >= -1e-6 && c[2] <= 1 + 1e-6;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Scale the chroma of a linear RGB colour in OKLab, keeping lightness.
 * If the result leaves the sRGB gamut, chroma is reduced (bisection) until it fits,
 * so hue is preserved instead of clipping channels independently.
 */
export function saturateLinear(r: number, g: number, b: number, sat: number, out: Vec3): Vec3 {
  const lab: Vec3 = [0, 0, 0];
  linearToOklab(r, g, b, lab);
  const [L, a, bb] = lab;
  oklabToLinear(L, a * sat, bb * sat, out);
  if (inGamut(out)) return out;
  let lo = 0;
  let hi = sat;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    oklabToLinear(L, a * mid, bb * mid, out);
    if (inGamut(out)) lo = mid;
    else hi = mid;
  }
  oklabToLinear(L, a * lo, bb * lo, out);
  out[0] = clamp01(out[0]);
  out[1] = clamp01(out[1]);
  out[2] = clamp01(out[2]);
  return out;
}

/**
 * Apply adjustments to a linear RGB image and convert it to the dithering
 * working space (mono or RGB, linear or sRGB-encoded).
 */
export function prepare(src: FloatImage, adj: Adjustments, opts: WorkingSpaceOptions): FloatImage {
  if (src.channels !== 3) throw new Error('prepare expects a 3-channel linear image');
  const { width, height } = src;
  const out = createFloatImage(width, height, opts.mono ? 1 : 3);
  const s = src.data;
  const d = out.data;

  const doSat = !opts.mono && Math.abs(adj.saturation - 1) > 1e-4;
  const contrast = Math.pow(4, adj.contrast);
  const brightness = adj.brightness * 0.5;
  const invGamma = 1 / Math.max(0.01, adj.gamma);
  const doTone = Math.abs(adj.brightness) > 1e-4 || Math.abs(adj.contrast) > 1e-4 || Math.abs(adj.gamma - 1) > 1e-4;
  const doGamma = Math.abs(invGamma - 1) > 1e-4;

  const tone = (lin: number): number => {
    let v = encodeFast(lin);
    v = clamp01((v - 0.5) * contrast + 0.5 + brightness);
    if (doGamma) v = Math.pow(v, invGamma);
    return decodeFast(v);
  };

  const c: Vec3 = [0, 0, 0];
  const n = width * height;
  for (let i = 0; i < n; i++) {
    let r = s[i * 3];
    let g = s[i * 3 + 1];
    let b = s[i * 3 + 2];
    if (doSat) {
      saturateLinear(r, g, b, adj.saturation, c);
      r = c[0];
      g = c[1];
      b = c[2];
    }
    if (doTone) {
      r = tone(r);
      g = tone(g);
      b = tone(b);
    }
    if (opts.mono) {
      const y = clamp01(luminance(r, g, b));
      d[i] = opts.linearLight ? y : encodeFast(y);
    } else if (opts.linearLight) {
      d[i * 3] = clamp01(r);
      d[i * 3 + 1] = clamp01(g);
      d[i * 3 + 2] = clamp01(b);
    } else {
      d[i * 3] = encodeFast(r);
      d[i * 3 + 1] = encodeFast(g);
      d[i * 3 + 2] = encodeFast(b);
    }
  }
  return out;
}
