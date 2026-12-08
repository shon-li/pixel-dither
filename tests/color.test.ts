import { describe, expect, it } from 'vitest';
import { decodeFast, encodeFast, linearToOklab, linearToSrgb, oklabToLinear, srgbToLinear, type Vec3 } from '../src/core/color.ts';

describe('sRGB transfer', () => {
  it('round-trips', () => {
    for (let i = 0; i <= 100; i++) {
      const v = i / 100;
      expect(linearToSrgb(srgbToLinear(v))).toBeCloseTo(v, 6);
    }
  });

  it('fast table versions match the exact curves', () => {
    for (let i = 0; i <= 1000; i++) {
      const v = i / 1000;
      expect(Math.abs(encodeFast(v) - linearToSrgb(v))).toBeLessThan(2e-3);
      expect(Math.abs(decodeFast(v) - srgbToLinear(v))).toBeLessThan(2e-4);
    }
  });
});

describe('OKLab', () => {
  it('maps white to L=1 with no chroma', () => {
    const lab = linearToOklab(1, 1, 1, [0, 0, 0]);
    expect(lab[0]).toBeCloseTo(1, 4);
    expect(lab[1]).toBeCloseTo(0, 4);
    expect(lab[2]).toBeCloseTo(0, 4);
  });

  it('round-trips colours', () => {
    const lab: Vec3 = [0, 0, 0];
    const rgb: Vec3 = [0, 0, 0];
    for (const c of [
      [0.2, 0.5, 0.9],
      [1, 0, 0],
      [0, 1, 0],
      [0.05, 0.05, 0.6],
    ] as Vec3[]) {
      linearToOklab(c[0], c[1], c[2], lab);
      oklabToLinear(lab[0], lab[1], lab[2], rgb);
      for (let i = 0; i < 3; i++) expect(rgb[i]).toBeCloseTo(c[i], 5);
    }
  });
});
