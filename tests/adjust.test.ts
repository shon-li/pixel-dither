import { describe, expect, it } from 'vitest';
import { NEUTRAL_ADJUSTMENTS, prepare, saturateLinear } from '../src/core/adjust.ts';
import { linearToOklab, linearToSrgb, type Vec3 } from '../src/core/color.ts';
import { createFloatImage } from '../src/core/image.ts';

function img3(pixels: Vec3[]) {
  const im = createFloatImage(pixels.length, 1, 3);
  pixels.forEach((p, i) => im.data.set(p, i * 3));
  return im;
}

const colours: Vec3[] = [
  [0.8, 0.2, 0.1],
  [0.1, 0.6, 0.3],
  [0.2, 0.2, 0.9],
  [0.5, 0.5, 0.5],
];

describe('prepare', () => {
  it('leaves colours unchanged with neutral adjustments (linear output)', () => {
    const out = prepare(img3(colours), NEUTRAL_ADJUSTMENTS, { mono: false, linearLight: true });
    colours.flat().forEach((v, i) => expect(out.data[i]).toBeCloseTo(v, 5));
  });

  it('encodes to sRGB when not dithering in linear light', () => {
    const out = prepare(img3(colours), NEUTRAL_ADJUSTMENTS, { mono: false, linearLight: false });
    colours.flat().forEach((v, i) => expect(Math.abs(out.data[i] - linearToSrgb(v))).toBeLessThan(2e-3));
  });

  it('saturation 0 gives gray (r = g = b)', () => {
    const out = prepare(img3(colours), { ...NEUTRAL_ADJUSTMENTS, saturation: 0 }, { mono: false, linearLight: true });
    for (let i = 0; i < colours.length; i++) {
      expect(out.data[i * 3]).toBeCloseTo(out.data[i * 3 + 1], 3);
      expect(out.data[i * 3 + 1]).toBeCloseTo(out.data[i * 3 + 2], 3);
    }
  });

  it('mono produces one channel', () => {
    const out = prepare(img3(colours), NEUTRAL_ADJUSTMENTS, { mono: true, linearLight: true });
    expect(out.channels).toBe(1);
    expect(out.data[3]).toBeCloseTo(0.5, 5);
  });

  it('brightness and contrast move values in the expected direction', () => {
    const gray = img3([[0.2, 0.2, 0.2]]);
    const brighter = prepare(gray, { ...NEUTRAL_ADJUSTMENTS, brightness: 0.3 }, { mono: true, linearLight: true });
    const darker = prepare(gray, { ...NEUTRAL_ADJUSTMENTS, gamma: 0.5 }, { mono: true, linearLight: true });
    expect(brighter.data[0]).toBeGreaterThan(0.2);
    expect(darker.data[0]).toBeLessThan(0.2);
  });
});

describe('saturateLinear', () => {
  it('keeps boosted colours in gamut and keeps OKLab lightness', () => {
    const out: Vec3 = [0, 0, 0];
    const lab: Vec3 = [0, 0, 0];
    const lab2: Vec3 = [0, 0, 0];
    for (const c of colours) {
      saturateLinear(c[0], c[1], c[2], 2, out);
      for (const v of out) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      linearToOklab(c[0], c[1], c[2], lab);
      linearToOklab(out[0], out[1], out[2], lab2);
      expect(lab2[0]).toBeCloseTo(lab[0], 2);
      // Chroma never decreases when boosting.
      expect(Math.hypot(lab2[1], lab2[2])).toBeGreaterThanOrEqual(Math.hypot(lab[1], lab[2]) - 1e-6);
    }
  });
});
