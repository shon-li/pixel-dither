import { U8_TO_LINEAR } from './color.ts';
import { createFloatImage, createRgbaImage, type FloatImage, type RgbaImage } from './image.ts';

/**
 * Box-average an 8-bit sRGB image down by `factor`, averaging in linear light.
 * Partial blocks at the right/bottom edge average only the pixels they cover.
 * Transparent pixels are composited over white.
 * Returns a 3-channel linear RGB image of size ceil(w/factor) × ceil(h/factor).
 */
export function boxDownscale(src: RgbaImage, factor: number): FloatImage {
  const n = Math.max(1, Math.floor(factor));
  const { width: w, height: h, data: px } = src;
  const ow = Math.ceil(w / n);
  const oh = Math.ceil(h / n);
  const out = createFloatImage(ow, oh, 3);
  const dst = out.data;
  const acc = new Float64Array(ow * 3);

  for (let oy = 0; oy < oh; oy++) {
    acc.fill(0);
    const y0 = oy * n;
    const y1 = Math.min(h, y0 + n);
    for (let y = y0; y < y1; y++) {
      let si = y * w * 4;
      for (let x = 0; x < w; x++, si += 4) {
        const a = px[si + 3] / 255;
        const bg = 1 - a; // white background, linear 1.0
        const ai = ((x / n) | 0) * 3;
        acc[ai] += U8_TO_LINEAR[px[si]] * a + bg;
        acc[ai + 1] += U8_TO_LINEAR[px[si + 1]] * a + bg;
        acc[ai + 2] += U8_TO_LINEAR[px[si + 2]] * a + bg;
      }
    }
    const rows = y1 - y0;
    let di = oy * ow * 3;
    for (let ox = 0; ox < ow; ox++, di += 3) {
      const cols = Math.min(w, ox * n + n) - ox * n;
      const inv = 1 / (rows * cols);
      dst[di] = acc[ox * 3] * inv;
      dst[di + 1] = acc[ox * 3 + 1] * inv;
      dst[di + 2] = acc[ox * 3 + 2] * inv;
    }
  }
  return out;
}

/**
 * Nearest-neighbour upscale by `factor`, cropped to `outW` × `outH`
 * (pass the original image size so partial edge blocks are trimmed).
 */
export function nearestUpscale(src: RgbaImage, factor: number, outW?: number, outH?: number): RgbaImage {
  const n = Math.max(1, Math.floor(factor));
  const w = outW ?? src.width * n;
  const h = outH ?? src.height * n;
  const out = createRgbaImage(w, h);
  const s = new Uint32Array(src.data.buffer, src.data.byteOffset, src.width * src.height);
  const d = new Uint32Array(out.data.buffer);
  const row = new Uint32Array(w);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(src.height - 1, (y / n) | 0);
    if (y % n === 0 || y === 0) {
      const so = sy * src.width;
      for (let x = 0; x < w; x++) row[x] = s[so + Math.min(src.width - 1, (x / n) | 0)];
    }
    d.set(row, y * w);
  }
  return out;
}
