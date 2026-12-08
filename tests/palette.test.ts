import { describe, expect, it } from 'vitest';
import { srgbToLinear } from '../src/core/color.ts';
import { buildPalette, nearestColor, parseHexPalette } from '../src/core/palette.ts';

describe('parseHexPalette', () => {
  it('reads #rgb and #rrggbb with any separators, with or without #', () => {
    const { colors, invalid } = parseHexPalette('#000, fff;\n#FF8000  1a2b3c');
    expect(colors).toEqual([
      [0, 0, 0],
      [255, 255, 255],
      [255, 128, 0],
      [26, 43, 60],
    ]);
    expect(invalid).toEqual([]);
  });

  it('drops duplicates and reports invalid tokens', () => {
    const { colors, invalid } = parseHexPalette('#fff #ffffff #12 nope #00ff00');
    expect(colors).toEqual([
      [255, 255, 255],
      [0, 255, 0],
    ]);
    expect(invalid).toEqual(['#12', 'nope']);
  });
});

describe('custom palettes', () => {
  const spec = { kind: 'custom' as const, colors: [[0, 0, 0], [255, 0, 0], [0, 128, 255], [255, 255, 255]] as [number, number, number][] };

  for (const linear of [true, false]) {
    it(`matches each palette colour to itself (${linear ? 'linear' : 'sRGB'})`, () => {
      const p = buildPalette(spec, linear);
      if (p.type !== 'colors') throw new Error('expected a colour palette');
      spec.colors.forEach(([r, g, b], i) => {
        const f = (v: number) => (linear ? srgbToLinear(v / 255) : v / 255);
        expect(nearestColor(p, f(r), f(g), f(b))).toBe(i);
      });
    });
  }

  it('picks the perceptually nearest colour', () => {
    const p = buildPalette(spec, true);
    if (p.type !== 'colors') throw new Error('expected a colour palette');
    expect(nearestColor(p, 0.6, 0.02, 0.03)).toBe(1); // dark-ish red → red
    expect(nearestColor(p, 0.9, 0.9, 0.95)).toBe(3); // near white → white
  });

  it('falls back to black and white when empty', () => {
    const p = buildPalette({ kind: 'custom', colors: [] }, true);
    expect(p.type === 'colors' && Array.from(p.u8)).toEqual([0, 0, 0, 255, 255, 255]);
  });
});
