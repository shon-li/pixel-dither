import { describe, expect, it } from 'vitest';
import { U8_TO_LINEAR } from '../src/core/color.ts';
import { boxDownscale, nearestUpscale } from '../src/core/resample.ts';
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
