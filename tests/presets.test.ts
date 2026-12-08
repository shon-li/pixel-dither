import { describe, expect, it } from 'vitest';
import { formatHexPalette, parseHexPalette, parsePaletteText } from '../src/core/palette.ts';
import { PRESETS, findPreset } from '../src/core/presets.ts';

describe('presets', () => {
  it('have unique ids', () => {
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
  });

  for (const p of PRESETS) {
    it(`${p.name}: every colour parses and none repeat`, () => {
      const tokens = p.colors.trim().split(/\s+/);
      const { colors, invalid } = parseHexPalette(p.colors);
      expect(invalid).toEqual([]);
      expect(colors.length).toBe(tokens.length);
      expect(colors.length).toBeGreaterThanOrEqual(2);
    });
  }

  it('are found by their select value', () => {
    expect(findPreset('preset:pico-8')?.name).toBe('PICO-8');
    expect(findPreset('preset:nope')).toBeUndefined();
    expect(findPreset('custom')).toBeUndefined();
  });
});

describe('parsePaletteText', () => {
  it('reads GIMP .gpl files', () => {
    const gpl = `GIMP Palette
Name: Test
Columns: 4
#
  0   0   0\tBlack
255 128   0 Orange
255 128   0 Orange again
 12  34  56`;
    expect(parsePaletteText(gpl)).toEqual({
      colors: [
        [0, 0, 0],
        [255, 128, 0],
        [12, 34, 56],
      ],
      invalid: [],
    });
  });

  it('reads Paint.NET .txt files (AARRGGBB, ; comments)', () => {
    const txt = `;paint.net Palette File
;Downloaded from somewhere
FF000000
FFFF004D
ff29adff`;
    expect(parsePaletteText(txt).colors).toEqual([
      [0, 0, 0],
      [255, 0, 77],
      [41, 173, 255],
    ]);
  });

  it('reads plain .hex lists', () => {
    expect(parsePaletteText('000000\nff004d\n29adff\n').colors).toEqual([
      [0, 0, 0],
      [255, 0, 77],
      [41, 173, 255],
    ]);
  });

  it('round-trips through formatHexPalette', () => {
    const colors: [number, number, number][] = [
      [0, 0, 0],
      [255, 0, 77],
      [1, 2, 3],
    ];
    expect(formatHexPalette(colors)).toBe('#000000 #ff004d #010203');
    expect(parseHexPalette(formatHexPalette(colors)).colors).toEqual(colors);
  });
});
