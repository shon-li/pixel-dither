import { describe, expect, it } from 'vitest';
import { srgbToLinear } from '../src/core/color.ts';
import { bayerMap, bayerRanks } from '../src/core/dither/bayer.ts';
import { BLUE_NOISE_RANKS, BLUE_NOISE_SIZE } from '../src/core/dither/bluenoise64.ts';
import { errorDiffusion } from '../src/core/dither/errorDiffusion.ts';
import { KERNELS, type KernelId } from '../src/core/dither/kernels.ts';
import { BLUE_NOISE, thresholdDither } from '../src/core/dither/threshold.ts';
import { createFloatImage, type FloatImage, type RgbaImage } from '../src/core/image.ts';
import { buildPalette, type FixedPaletteSpec as PaletteSpec, type Palette } from '../src/core/palette.ts';
import { columnMean, grayRamp } from './helpers.ts';

type Ditherer = (img: FloatImage, palette: Palette, strength?: number) => RgbaImage;

const W = 256;
const H = 128;

const ed =
  (kernel: KernelId, clampError = false): Ditherer =>
  (img, palette, strength = 1) =>
    errorDiffusion(img, palette, { kernel, serpentine: true, strength, clampError });

const methods: Record<string, Ditherer> = {
  ...Object.fromEntries(Object.keys(KERNELS).map((k) => [k, ed(k as KernelId)])),
  'floyd-steinberg (clamped)': ed('floyd-steinberg', true),
  'blue noise': (img, palette, strength = 1) => thresholdDither(img, palette, BLUE_NOISE, { strength, perChannel: false }),
  'bayer 8': (img, palette, strength = 1) => thresholdDither(img, palette, bayerMap(8), { strength, perChannel: false }),
};

/** Same ramp as grayRamp, copied into three equal channels. */
function rgbRamp(): FloatImage {
  const g = grayRamp(W, H);
  const img = createFloatImage(W, H, 3);
  for (let i = 0; i < W * H; i++) img.data.fill(g.data[i], i * 3, i * 3 + 3);
  return img;
}

// A custom palette that happens to be black, gray and white, so tone is easy to check.
const customGray: PaletteSpec = { kind: 'custom', colors: [[0, 0, 0], [128, 128, 128], [255, 255, 255]] };

function expectTonePreserved(out: RgbaImage, linear: boolean, tolerance: number) {
  const toValue = (u8: number) => (linear ? srgbToLinear(u8 / 255) : u8 / 255);
  const strip = W / 16;
  for (let s = 0; s < 16; s++) {
    const x0 = s * strip;
    let expected = 0;
    for (let x = x0; x < x0 + strip; x++) expected += x / (W - 1);
    expected /= strip;
    expect(Math.abs(columnMean(out, x0, x0 + strip, toValue) - expected)).toBeLessThan(tolerance);
  }
}

for (const [name, run] of Object.entries(methods)) {
  // Atkinson only diffuses 6/8 of the error, so it clips shadows and highlights by design
  // (worst strip is ~0.09 off near the ends of the ramp).
  const tolerance = name === 'atkinson' ? 0.1 : 0.03;

  describe(name, () => {
    for (const spec of [
      { kind: 'bw', levels: 2 },
      { kind: 'gray', levels: 4 },
    ] as PaletteSpec[]) {
      for (const linear of [false, true]) {
        it(`keeps the local tone of a ramp (${spec.kind}, ${linear ? 'linear' : 'sRGB'})`, () => {
          expectTonePreserved(run(grayRamp(W, H), buildPalette(spec, linear)), linear, tolerance);
        });
      }

      it(`only outputs palette colours (${spec.kind})`, () => {
        const palette = buildPalette(spec, true);
        if (palette.type !== 'levels') throw new Error('expected levels');
        const out = run(grayRamp(W, H), palette);
        const allowed = new Set(Array.from(palette.levelsU8));
        for (let i = 0; i < out.data.length; i += 4) {
          expect(allowed.has(out.data[i])).toBe(true);
          expect(out.data[i]).toBe(out.data[i + 1]);
          expect(out.data[i + 3]).toBe(255);
        }
      });
    }

    it('keeps the local tone with a custom palette', () => {
      expectTonePreserved(run(rgbRamp(), buildPalette(customGray, true)), true, tolerance + 0.01);
    });

    it('only outputs custom palette colours', () => {
      const spec: PaletteSpec = { kind: 'custom', colors: [[20, 12, 28], [210, 125, 44], [109, 194, 202], [222, 238, 214]] };
      const palette = buildPalette(spec, true);
      const img = createFloatImage(64, 32, 3);
      for (let i = 0; i < 64 * 32; i++) img.data.set([(i % 64) / 63, (i >> 6) / 31, 0.4], i * 3);
      const out = run(img, palette);
      const allowed = new Set(spec.colors.map((c) => c.join(',')));
      for (let i = 0; i < out.data.length; i += 4) {
        expect(allowed.has(`${out.data[i]},${out.data[i + 1]},${out.data[i + 2]}`)).toBe(true);
      }
    });

    it('strength 0 is plain posterisation', () => {
      const out = run(grayRamp(W, H), buildPalette({ kind: 'bw', levels: 2 }, false), 0);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const v = x / (W - 1);
          expect(out.data[(y * W + x) * 4]).toBe(v > 0.5 ? 255 : 0);
        }
      }
    });
  });
}

describe('kernels', () => {
  it('weights sum to 1 (Atkinson: 3/4) and only point forward', () => {
    for (const [id, k] of Object.entries(KERNELS)) {
      const sum = k.taps.reduce((s, t) => s + t.w, 0);
      expect(sum).toBeCloseTo(id === 'atkinson' ? 0.75 : 1, 10);
      for (const t of k.taps) expect(t.dy > 0 || (t.dy === 0 && t.dx > 0)).toBe(true);
    }
  });
});

describe('Bayer matrix', () => {
  it('matches the classic 2×2 and 4×4 matrices', () => {
    expect(Array.from(bayerRanks(2))).toEqual([0, 2, 3, 1]);
    expect(Array.from(bayerRanks(4))).toEqual([0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]);
  });

  it('contains every rank once for all sizes', () => {
    for (const n of [2, 4, 8, 16]) {
      const ranks = Array.from(bayerRanks(n)).sort((a, b) => a - b);
      expect(ranks).toEqual(Array.from({ length: n * n }, (_, i) => i));
    }
  });
});

describe('blue-noise texture', () => {
  const n = BLUE_NOISE_SIZE * BLUE_NOISE_SIZE;

  it('contains every rank exactly once', () => {
    const seen = new Uint8Array(n);
    for (const r of BLUE_NOISE_RANKS) seen[r]++;
    expect(Array.from(seen).every((c) => c === 1)).toBe(true);
  });

  it('has little low-frequency energy (is actually blue)', () => {
    const size = BLUE_NOISE_SIZE;
    const v = Array.from(BLUE_NOISE.values, (t) => t - 0.5);
    let low = 0;
    let lowCount = 0;
    let total = 0;
    let totalCount = 0;
    for (let fy = 0; fy < size; fy++) {
      for (let fx = 0; fx < size; fx++) {
        if (fx === 0 && fy === 0) continue;
        let re = 0;
        let im = 0;
        for (let y = 0; y < size; y++)
          for (let x = 0; x < size; x++) {
            const a = (-2 * Math.PI * (fx * x + fy * y)) / size;
            re += v[y * size + x] * Math.cos(a);
            im += v[y * size + x] * Math.sin(a);
          }
        const p = re * re + im * im;
        const r = Math.hypot(Math.min(fx, size - fx), Math.min(fy, size - fy));
        total += p;
        totalCount++;
        if (r < size / 8) {
          low += p;
          lowCount++;
        }
      }
    }
    // White noise would give a ratio near 1.
    expect(low / lowCount / (total / totalCount)).toBeLessThan(0.15);
  });
});
