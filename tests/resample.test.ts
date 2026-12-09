import { describe, expect, it } from 'vitest';
import { U8_TO_LINEAR } from '../src/core/color.ts';
import { areaResample, boxDownscale, nearestUpscale, wallpaperFraming } from '../src/core/resample.ts';
import { rgbaFrom } from './helpers.ts';

describe('boxDownscale', () => {
  it('averages each block in linear light', () => {
    // 2×2 checker of black and white → one pixel of linear 0.5.
    const src = rgbaFrom(2, 2, (x, y) => ((x + y) % 2 ? [255, 255, 255] : [0, 0, 0]));
    const out = boxDownscale(src, 2);
    expect(out.width).toBe(1);
    expect(out.height).toBe(1);
    expect(out.data[0]).toBeCloseTo(0.5, 6);
  });

  it('handles partial edge blocks', () => {
    // 5×3 image, factor 2 → 3×2. Last column/row blocks are partial.
    const src = rgbaFrom(5, 3, (x) => (x === 4 ? [255, 255, 255] : [0, 0, 0]));
    const out = boxDownscale(src, 2);
    expect(out.width).toBe(3);
    expect(out.height).toBe(2);
    // Right edge block only covers column 4 (white).
    expect(out.data[(0 * 3 + 2) * 3]).toBeCloseTo(1, 6);
    expect(out.data[(1 * 3 + 2) * 3]).toBeCloseTo(1, 6);
    expect(out.data[0]).toBeCloseTo(0, 6);
  });

  it('is a plain conversion at factor 1', () => {
    const src = rgbaFrom(3, 2, (x, y) => [x * 40, y * 90, 200]);
    const out = boxDownscale(src, 1);
    expect(out.width).toBe(3);
    expect(out.data[(1 * 3 + 2) * 3 + 1]).toBeCloseTo(U8_TO_LINEAR[90], 6);
  });
});

describe('nearestUpscale', () => {
  it('produces uniform N×N blocks cropped to the requested size', () => {
    const src = rgbaFrom(3, 2, (x, y) => [x * 100, y * 100, 7]);
    const out = nearestUpscale(src, 4, 10, 7);
    expect(out.width).toBe(10);
    expect(out.height).toBe(7);
    for (let y = 0; y < 7; y++)
      for (let x = 0; x < 10; x++) {
        const o = (y * 10 + x) * 4;
        expect(out.data[o]).toBe(Math.floor(x / 4) * 100);
        expect(out.data[o + 1]).toBe(Math.floor(y / 4) * 100);
      }
  });
});

describe('nearestUpscale with an offset', () => {
  it('starts that many pixels into the enlarged image', () => {
    const src = rgbaFrom(3, 1, (x) => [x * 100, 0, 0]);
    const out = nearestUpscale(src, 4, 8, 1, 2, 0);
    // Enlarged row: 0 0 0 0 100 100 100 100 200 …; skip 2.
    expect(Array.from({ length: 8 }, (_, x) => out.data[x * 4])).toEqual([0, 0, 100, 100, 100, 100, 200, 200]);
  });
});

describe('areaResample', () => {
  it('matches boxDownscale for a whole-number ratio', () => {
    const src = rgbaFrom(8, 6, (x, y) => [x * 30, y * 40, (x * y) % 255]);
    const a = areaResample(src, { x: 0, y: 0, w: 8, h: 6 }, 4, 3);
    const b = boxDownscale(src, 2);
    for (let i = 0; i < a.data.length; i++) expect(a.data[i]).toBeCloseTo(b.data[i], 5);
  });

  it('weights pixels by how much of each a cell covers', () => {
    // Linear values 0, 1, 1 into two cells of 1.5 px: (0 + 0.5) / 1.5 and (0.5 + 1) / 1.5.
    const src = rgbaFrom(3, 1, (x) => (x === 0 ? [0, 0, 0] : [255, 255, 255]));
    const out = areaResample(src, { x: 0, y: 0, w: 3, h: 1 }, 2, 1);
    expect(out.data[0]).toBeCloseTo(1 / 3, 5);
    expect(out.data[3]).toBeCloseTo(1, 5);
  });

  it('repeats the edge pixels outside the picture', () => {
    const src = rgbaFrom(2, 1, (x) => (x === 0 ? [0, 0, 0] : [255, 255, 255]));
    const out = areaResample(src, { x: -2, y: -1, w: 6, h: 3 }, 3, 1);
    expect(out.data[0]).toBeCloseTo(0, 5); // covers [-2, 0): the black edge pixel
    expect(out.data[3]).toBeCloseTo(0.5, 5); // [0, 2): half black, half white
    expect(out.data[6]).toBeCloseTo(1, 5); // [2, 4): the white edge pixel
  });
});

describe('wallpaperFraming', () => {
  it('fits a 3:2 picture to 4K by cropping top and bottom', () => {
    const f = wallpaperFraming(960, 640, 3840, 2160, 8);
    expect(f).toMatchObject({ cols: 480, rows: 270, offsetX: 0, offsetY: 0 });
    expect(f.crop.x).toBeCloseTo(0);
    expect(f.crop.w).toBeCloseTo(960);
    expect(f.crop.h).toBeCloseTo(540);
    expect(f.crop.y).toBeCloseTo(50);
  });

  it('grows the grid and centres it when the block size does not divide the output', () => {
    const f = wallpaperFraming(3840, 2160, 3840, 2160, 7);
    // 549 × 7 = 3843 (3 extra: 1 left, 2 right); 309 × 7 = 2163.
    expect(f).toMatchObject({ cols: 549, rows: 309, offsetX: 1, offsetY: 1 });
    expect(f.crop.x).toBeCloseTo(-1);
    expect(f.crop.w).toBeCloseTo(3843);
  });

  it('fits a landscape picture to a portrait phone by cropping the sides', () => {
    const f = wallpaperFraming(1600, 900, 1179, 2556, 9);
    expect(f.crop.h).toBeGreaterThan(899);
    expect(f.crop.w).toBeLessThan(500);
    expect(f.crop.x + f.crop.w / 2).toBeCloseTo(800, 0);
  });
});
