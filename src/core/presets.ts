/** Built-in palettes. Colours are hex strings in the same format the custom-palette box accepts. */
export interface PalettePreset {
  id: string;
  name: string;
  group: string;
  colors: string;
  /** Who made or measured the palette, shown under the swatches. */
  credit?: string;
}

export const PRESETS: PalettePreset[] = [
  // ---- Retro hardware ----
  {
    id: 'cga-1',
    name: 'CGA cyan / magenta',
    group: 'Retro hardware',
    colors: '#000000 #55ffff #ff55ff #ffffff',
  },
  {
    id: 'cga-0',
    name: 'CGA green / red / yellow',
    group: 'Retro hardware',
    colors: '#000000 #55ff55 #ff5555 #ffff55',
  },
  {
    id: 'ega-16',
    name: 'CGA / EGA 16',
    group: 'Retro hardware',
    colors:
      '#000000 #0000aa #00aa00 #00aaaa #aa0000 #aa00aa #aa5500 #aaaaaa ' +
      '#555555 #5555ff #55ff55 #55ffff #ff5555 #ff55ff #ffff55 #ffffff',
  },
  {
    id: 'vga-16',
    name: 'VGA / Windows 16',
    group: 'Retro hardware',
    colors:
      '#000000 #800000 #008000 #808000 #000080 #800080 #008080 #c0c0c0 ' +
      '#808080 #ff0000 #00ff00 #ffff00 #0000ff #ff00ff #00ffff #ffffff',
  },
  {
    id: 'c64',
    name: 'Commodore 64',
    group: 'Retro hardware',
    colors:
      '#000000 #ffffff #68372b #70a4b2 #6f3d86 #588d43 #352879 #b8c76f ' +
      '#6f4f25 #433900 #9a6759 #444444 #6c6c6c #9ad284 #6c5eb5 #959595',
    credit: 'Colours measured by Philip “Pepto” Timmermann',
  },
  {
    id: 'zx-spectrum',
    name: 'ZX Spectrum',
    group: 'Retro hardware',
    colors:
      '#000000 #0000d7 #d70000 #d700d7 #00d700 #00d7d7 #d7d700 #d7d7d7 ' +
      '#0000ff #ff0000 #ff00ff #00ff00 #00ffff #ffff00 #ffffff',
  },
  {
    id: 'green-lcd',
    name: 'Green LCD (4 shades)',
    group: 'Retro hardware',
    colors: '#0f380f #306230 #8bac0f #9bbc0f',
  },

  // ---- Pixel-art palettes ----
  {
    id: 'pico-8',
    name: 'PICO-8',
    group: 'Pixel art',
    colors:
      '#000000 #1d2b53 #7e2553 #008751 #ab5236 #5f574f #c2c3c7 #fff1e8 ' +
      '#ff004d #ffa300 #ffec27 #00e436 #29adff #83769c #ff77a8 #ffccaa',
    credit: 'Palette of the PICO-8 fantasy console by Lexaloffle',
  },
  {
    id: 'sweetie-16',
    name: 'Sweetie 16',
    group: 'Pixel art',
    colors:
      '#1a1c2c #5d275d #b13e53 #ef7d57 #ffcd75 #a7f070 #38b764 #257179 ' +
      '#29366f #3b5dc9 #41a6f6 #73eff7 #f4f4f4 #94b0c2 #566c86 #333c57',
    credit: 'By GrafxKid',
  },

  // ---- Monochrome ----
  {
    id: 'amber',
    name: 'Amber monitor',
    group: 'Monochrome',
    colors: '#1f1300 #ffb000',
  },
  {
    id: 'green-phosphor',
    name: 'Green phosphor',
    group: 'Monochrome',
    colors: '#001a00 #33ff33',
  },
  {
    id: 'ink-paper',
    name: 'Ink on paper',
    group: 'Monochrome',
    colors: '#22201e #f2ead8',
  },
  {
    id: 'sepia',
    name: 'Sepia (5 tones)',
    group: 'Monochrome',
    colors: '#2b1d14 #5e4330 #9c7a5a #d9c3a0 #f5ead5',
  },
  {
    id: 'blueprint',
    name: 'Blueprint',
    group: 'Monochrome',
    colors: '#0d2b57 #2c5d9c #a9c8ee #f4f8ff',
  },

  // ---- Print & mood ----
  {
    id: 'cmyk',
    name: 'Print (CMY + K + paper)',
    group: 'Print & mood',
    colors: '#000000 #00aeef #ec008c #fff200 #ffffff',
  },
  {
    id: 'risograph',
    name: 'Two-ink riso (pink + blue)',
    group: 'Print & mood',
    colors: '#f7f3ea #ff48b0 #0078bf #3f2a6b',
  },
  {
    id: 'sunset',
    name: 'Sunset',
    group: 'Print & mood',
    colors: '#1b1029 #4a1c40 #8f2d56 #d95d39 #f0a04b #f7d488 #fff4e0',
  },
  {
    id: 'ocean',
    name: 'Ocean',
    group: 'Print & mood',
    colors: '#0b1d2e #10375c #1b6d8a #2ba3a8 #7fd1c3 #e8f6ef',
  },
];

export const PRESET_PREFIX = 'preset:';

export function findPreset(paletteValue: string): PalettePreset | undefined {
  if (!paletteValue.startsWith(PRESET_PREFIX)) return undefined;
  const id = paletteValue.slice(PRESET_PREFIX.length);
  return PRESETS.find((p) => p.id === id);
}
