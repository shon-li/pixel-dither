import { createFloatImage, createRgbaImage, type FloatImage, type RgbaImage } from '../src/core/image.ts';

/** Horizontal 0 → 1 ramp, one channel, in whatever space the caller wants. */
export function grayRamp(width: number, height: number): FloatImage {
  const img = createFloatImage(width, height, 1);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) img.data[y * width + x] = x / (width - 1);
  return img;
}

/** Fill an RGBA image from a per-pixel function returning [r, g, b] in 0 … 255. */
export function rgbaFrom(width: number, height: number, f: (x: number, y: number) => [number, number, number]): RgbaImage {
  const img = createRgbaImage(width, height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [r, g, b] = f(x, y);
      const o = (y * width + x) * 4;
      img.data[o] = r;
      img.data[o + 1] = g;
      img.data[o + 2] = b;
      img.data[o + 3] = 255;
    }
  return img;
}

/** Mean of the R channel over a column range, mapped through `toValue`. */
export function columnMean(img: RgbaImage, x0: number, x1: number, toValue: (u8: number) => number): number {
  let sum = 0;
  let n = 0;
  for (let y = 0; y < img.height; y++)
    for (let x = x0; x < x1; x++) {
      sum += toValue(img.data[(y * img.width + x) * 4]);
      n++;
    }
  return sum / n;
}
