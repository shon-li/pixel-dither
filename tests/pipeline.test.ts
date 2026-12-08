import { describe, expect, it } from 'vitest';
import { NEUTRAL_ADJUSTMENTS } from '../src/core/adjust.ts';
import { PipelineCache, runPipeline, type DitherParams } from '../src/core/pipeline.ts';
import { rgbaFrom } from './helpers.ts';

const params = (over: Partial<DitherParams> = {}): DitherParams => ({
  pixelSize: 4,
  method: 'error-diffusion',
  kernel: 'floyd-steinberg',
  serpentine: true,
  clampError: false,
  bayerSize: 8,
  strength: 1,
  perChannel: false,
  palette: { kind: 'rgb', levels: 2 },
  linearLight: true,
  adjust: NEUTRAL_ADJUSTMENTS,
  ...over,
});

// 50×30 colourful gradient (not divisible by 4, to exercise edge blocks).
const src = rgbaFrom(50, 30, (x, y) => [x * 5, y * 8, 255 - x * 4]);

describe('pipeline', () => {
  for (const method of ['error-diffusion', 'blue-noise', 'bayer'] as const) {
    it(`${method}: output is source-sized and made of uniform N×N blocks`, () => {
      const n = 4;
      const out = runPipeline(src, params({ method, pixelSize: n }));
      expect(out.width).toBe(50);
      expect(out.height).toBe(30);
      const px = new Uint32Array(out.data.buffer);
      for (let y = 0; y < out.height; y++)
        for (let x = 0; x < out.width; x++) {
          const anchor = px[Math.floor(y / n) * n * out.width + Math.floor(x / n) * n];
          expect(px[y * out.width + x]).toBe(anchor);
        }
    });
  }

  it('works end to end with a custom palette', () => {
    const colors: [number, number, number][] = [[0, 0, 0], [255, 0, 77], [41, 173, 255], [255, 241, 232]];
    for (const method of ['error-diffusion', 'blue-noise', 'bayer'] as const) {
      const out = runPipeline(src, params({ method, palette: { kind: 'custom', colors }, adjust: { ...NEUTRAL_ADJUSTMENTS, saturation: 1.5 } }));
      const allowed = new Set(colors.map((c) => c.join(',')));
      for (let i = 0; i < out.data.length; i += 4) expect(allowed.has(`${out.data[i]},${out.data[i + 1]},${out.data[i + 2]}`)).toBe(true);
    }
  });

  it('adaptive palette: output uses only the colours it reports', () => {
    const cache = new PipelineCache();
    cache.setSource(src);
    for (const method of ['error-diffusion', 'blue-noise', 'bayer'] as const) {
      const { image, colors } = cache.renderSmall(params({ method, palette: { kind: 'adaptive', count: 6 } }));
      expect(colors).not.toBeNull();
      const allowed = new Set<string>();
      for (let i = 0; i < colors!.length; i += 3) allowed.add(`${colors![i]},${colors![i + 1]},${colors![i + 2]}`);
      expect(allowed.size).toBeLessThanOrEqual(6);
      for (let i = 0; i < image.data.length; i += 4) expect(allowed.has(`${image.data[i]},${image.data[i + 1]},${image.data[i + 2]}`)).toBe(true);
    }
  });

  it('level palettes report no colour list', () => {
    const cache = new PipelineCache();
    cache.setSource(src);
    expect(cache.renderSmall(params()).colors).toBeNull();
  });

  it('pixel size 1 keeps full resolution', () => {
    const out = runPipeline(src, params({ pixelSize: 1 }));
    expect(out.width).toBe(50);
    expect(out.height).toBe(30);
  });

  it('cache gives the same result as the plain pipeline', () => {
    const cache = new PipelineCache();
    cache.setSource(src);
    const p = params({ method: 'blue-noise', pixelSize: 3 });
    cache.renderSmall(params({ pixelSize: 3, adjust: { ...NEUTRAL_ADJUSTMENTS, saturation: 1.5 } }));
    expect(Array.from(cache.renderFull(p).data)).toEqual(Array.from(runPipeline(src, p).data));
  });
});
