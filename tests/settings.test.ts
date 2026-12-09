import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, MAX_BLOCKS, blockCount, exactBlockSizes, outputParams } from '../src/ui/settings.ts';

const settings = (over: Partial<typeof DEFAULT_SETTINGS> = {}) => ({ ...DEFAULT_SETTINGS, ...over });

describe('settings helpers', () => {
  it('exactBlockSizes lists the sizes that divide both sides', () => {
    expect(exactBlockSizes(3840, 2160, 16)).toEqual([1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 16]);
    expect(exactBlockSizes(1179, 2556, 16)).toEqual([1, 3, 9]);
  });

  it('blockCount uses the picture size, or the fixed output size', () => {
    expect(blockCount(settings({ pixelSize: 4 }), { width: 50, height: 30 })).toBe(13 * 8);
    expect(blockCount(settings({ pixelSize: 8, outputSize: '4k' }), { width: 50, height: 30 })).toBe(480 * 270);
  });

  it('the largest output fits under the block limit from 2 px blocks up', () => {
    const big = settings({ outputSize: 'custom', outputWidth: 8192, outputHeight: 8192 });
    expect(blockCount({ ...big, pixelSize: 1 }, { width: 1, height: 1 })).toBeGreaterThan(MAX_BLOCKS);
    expect(blockCount({ ...big, pixelSize: 2 }, { width: 1, height: 1 })).toBeLessThanOrEqual(MAX_BLOCKS);
  });

  it('outputParams carries the framing, or is null for the picture size', () => {
    expect(outputParams(settings())).toBeNull();
    expect(outputParams(settings({ outputSize: '1080p', outputFit: 'fit', outputScale: 2, outputAlignX: 0, outputBars: 'light' }))).toEqual({
      width: 1920,
      height: 1080,
      fit: 'fit',
      scale: 2,
      alignX: 0,
      alignY: 0.5,
      bars: 'light',
    });
  });
});
