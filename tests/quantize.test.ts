import { describe, expect, it } from 'vitest';
import { linearToOklab, srgbToLinear, type Vec3 } from '../src/core/color.ts';
import { createFloatImage, type FloatImage } from '../src/core/image.ts';
import { buildColorPalette, nearestColor, nearestColorExact } from '../src/core/palette.ts';
import { adaptivePalette, type Rgb8 } from '../src/core/quantize.ts';

/** Linear-light RGB image from a function returning 8-bit sRGB. */
function image(w: number, h: number, f: (x: number, y: number) => Rgb8): FloatImage {
  const img = createFloatImage(w, h, 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = f(x, y);
      img.data.set(c.map((v) => srgbToLinear(v / 255)), (y * w + x) * 3);
    }
  return img;
}

const lab = (c: Rgb8): Vec3 => linearToOklab(srgbToLinear(c[0] / 255), srgbToLinear(c[1] / 255), srgbToLinear(c[2] / 255), [0, 0, 0]);
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Mean OKLab distance from each pixel to its nearest palette colour. */
function meanError(f: (x: number, y: number) => Rgb8, w: number, h: number, palette: Rgb8[]): number {
  const pl = palette.map(lab);
  let sum = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = lab(f(x, y));
      sum += Math.min(...pl.map((q) => dist(p, q)));
    }
  return sum / (w * h);
}

// A colourful test picture: hue/lightness gradients.
const W = 120;
const H = 80;
const picture = (x: number, y: number): Rgb8 => [Math.round((x / W) * 255), Math.round((y / H) * 255), Math.round(((x + y) / (W + H)) * 180 + 40)];

describe('adaptivePalette', () => {
  it('recovers the exact colours of an image that has only a few', () => {
    const blocks: Rgb8[] = [
      [20, 30, 200],
      [230, 40, 60],
      [250, 240, 220],
      [10, 10, 10],
    ];
    const img = image(40, 40, (x, y) => blocks[(x < 20 ? 0 : 1) + (y < 20 ? 0 : 2)]);
    const pal = adaptivePalette(img, 4, true);
    expect(pal.length).toBe(4);
    for (const b of blocks) expect(Math.min(...pal.map((c) => Math.max(...c.map((v, i) => Math.abs(v - b[i])))))).toBeLessThanOrEqual(1);
  });

  it('never returns more colours than the image has', () => {
    const img = image(10, 10, (x) => (x < 5 ? [0, 0, 0] : [255, 255, 255]));
    expect(adaptivePalette(img, 16, true)).toEqual([
      [0, 0, 0],
      [255, 255, 255],
    ]);
  });

  it('is deterministic, sorted dark to light, and within the requested size', () => {
    const img = image(W, H, picture);
    const a = adaptivePalette(img, 12, false);
    const b = adaptivePalette(img, 12, false);
    expect(a).toEqual(b);
    expect(a.length).toBeLessThanOrEqual(12);
    const L = a.map((c) => lab(c)[0]);
    for (let i = 1; i < L.length; i++) expect(L[i]).toBeGreaterThanOrEqual(L[i - 1] - 0.02);
  });

  it('fits the image better than a fixed palette of the same size', () => {
    const adaptive = adaptivePalette(image(W, H, picture), 8, true);
    const cube: Rgb8[] = [0, 1].flatMap((r) => [0, 1].flatMap((g) => [0, 1].map((b) => [r * 255, g * 255, b * 255] as Rgb8)));
    expect(meanError(picture, W, H, adaptive)).toBeLessThan(meanError(picture, W, H, cube) * 0.6);
  });

  it('gives the same palette whether working in linear light or sRGB', () => {
    const lin = adaptivePalette(image(W, H, picture), 8, true);
    const srgbImg = createFloatImage(W, H, 3);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) srgbImg.data.set(picture(x, y).map((v) => v / 255), (y * W + x) * 3);
    const srgb = adaptivePalette(srgbImg, 8, false);
    expect(srgb.length).toBe(lin.length);
    srgb.forEach((c, i) => c.forEach((v, j) => expect(Math.abs(v - lin[i][j])).toBeLessThanOrEqual(2)));
  });
});

describe('nearestColor cache', () => {
  it('picks a colour within a hair of the exact nearest', () => {
    const colors: Rgb8[] = [
      [26, 28, 44], [93, 39, 93], [177, 62, 83], [239, 125, 87], [255, 205, 117], [167, 240, 112],
      [56, 183, 100], [37, 113, 121], [41, 54, 111], [59, 93, 201], [65, 166, 246], [115, 239, 247],
    ];
    const pal = buildColorPalette(colors, true);
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let worst = 0;
    for (let i = 0; i < 3000; i++) {
      const c: Vec3 = [rand(), rand(), rand()];
      const p = linearToOklab(c[0], c[1], c[2], [0, 0, 0]);
      const got = lab(colors[nearestColor(pal, c[0], c[1], c[2])]);
      const best = lab(colors[nearestColorExact(pal, c[0], c[1], c[2])]);
      worst = Math.max(worst, dist(p, got) - dist(p, best));
    }
    // A grid step is 1/63 in sRGB; the chosen colour is never meaningfully worse.
    expect(worst).toBeLessThan(0.01);
  });
});
