// Colour-space helpers: sRGB transfer curve and OKLab.
// All float values are in [0, 1] unless noted.

export function srgbToLinear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(v: number): number {
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

/** 8-bit sRGB value → linear float. */
export const U8_TO_LINEAR: Float32Array = (() => {
  const t = new Float32Array(256);
  for (let i = 0; i < 256; i++) t[i] = srgbToLinear(i / 255);
  return t;
})();

// Fast table-based curves for per-pixel loops over large images.
const LUT_SIZE = 4096;
const ENCODE_LUT = new Float32Array(LUT_SIZE + 1);
const DECODE_LUT = new Float32Array(LUT_SIZE + 1);
for (let i = 0; i <= LUT_SIZE; i++) {
  ENCODE_LUT[i] = linearToSrgb(i / LUT_SIZE);
  DECODE_LUT[i] = srgbToLinear(i / LUT_SIZE);
}

function lerpLut(lut: Float32Array, v: number): number {
  if (v <= 0) return lut[0];
  if (v >= 1) return lut[LUT_SIZE];
  const x = v * LUT_SIZE;
  const i = x | 0;
  const f = x - i;
  return lut[i] + (lut[i + 1] - lut[i]) * f;
}

/** Linear → sRGB, clamped to [0, 1], table-interpolated. */
export const encodeFast = (v: number): number => lerpLut(ENCODE_LUT, v);
/** sRGB → linear, clamped to [0, 1], table-interpolated. */
export const decodeFast = (v: number): number => lerpLut(DECODE_LUT, v);

/** Rec. 709 luminance of a linear RGB colour. */
export function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export type Vec3 = [number, number, number];

/** Linear sRGB → OKLab (Björn Ottosson). Writes into `out`. */
export function linearToOklab(r: number, g: number, b: number, out: Vec3): Vec3 {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return out;
}

/** OKLab → linear sRGB (may be out of gamut). Writes into `out`. */
export function oklabToLinear(L: number, a: number, b: number, out: Vec3): Vec3 {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  out[0] = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  out[1] = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  out[2] = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return out;
}
