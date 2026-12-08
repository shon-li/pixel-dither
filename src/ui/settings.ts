import type { BayerSize } from '../core/dither/bayer.ts';
import type { KernelId } from '../core/dither/kernels.ts';
import { parseHexPalette, type PaletteKind, type PaletteSpec } from '../core/palette.ts';
import { findPreset, PRESET_PREFIX } from '../core/presets.ts';
import type { DitherParams } from '../core/pipeline.ts';

/** UI-level settings: integer slider values as shown to the user. */
export interface Settings {
  pixelSize: number;
  method: DitherParams['method'];
  kernel: KernelId;
  strength: number; // 0 … 100
  serpentine: boolean;
  clampError: boolean;
  bayerSize: string; // '2' | '4' | '8' | '16'
  perChannel: boolean;
  linearLight: boolean;
  /** A palette kind, or 'preset:<id>' for a built-in palette. */
  palette: PaletteKind | `${typeof PRESET_PREFIX}${string}`;
  levels: number;
  customPalette: string;
  /** Number of colours for the adaptive palette. */
  adaptiveColors: number;
  brightness: number; // −100 … 100
  contrast: number; // −100 … 100
  gamma: number; // −100 … 100, log scale: gamma = 4^(v/100), i.e. 0.25 … 4
  saturation: number; // 0 … 200 (%)
  zoom: 'fit' | '1' | '2' | '4';
  compare: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  pixelSize: 4,
  method: 'error-diffusion',
  kernel: 'floyd-steinberg',
  strength: 100,
  serpentine: true,
  clampError: false,
  bayerSize: '8',
  perChannel: false,
  linearLight: true,
  palette: 'rgb',
  levels: 2,
  adaptiveColors: 16,
  customPalette: '#1a1c2c #5d275d #b13e53 #ef7d57 #ffcd75 #a7f070 #38b764 #257179 #29366f #3b5dc9 #41a6f6 #73eff7 #f4f4f4 #94b0c2 #566c86 #333c57',
  brightness: 0,
  contrast: 0,
  gamma: 0,
  saturation: 100,
  zoom: 'fit',
  compare: false,
};

export const MAX_LEVELS = { bw: 2, gray: 16, rgb: 8 } as const;

/** Whether the palette is a list of colours typed or chosen by the user (custom or preset). */
export const isColorList = (palette: Settings['palette']): boolean => palette === 'custom' || palette.startsWith(PRESET_PREFIX);

/** Hex text for the current colour-list palette (the preset's colours, or the custom text). */
export function colorListText(s: Settings): string {
  return findPreset(s.palette)?.colors ?? s.customPalette;
}

/** Gamma slider position → gamma value (log scale, 0 = 1.00). */
export const gammaValue = (v: number): number => Math.pow(4, v / 100);

function paletteSpec(s: Settings): PaletteSpec {
  const p = s.palette;
  if (p === 'bw' || p === 'gray' || p === 'rgb') return { kind: p, levels: Math.min(s.levels, MAX_LEVELS[p]) };
  if (p === 'adaptive') return { kind: 'adaptive', count: s.adaptiveColors };
  return { kind: 'custom', colors: parseHexPalette(colorListText(s)).colors };
}

export function toParams(s: Settings): DitherParams {
  return {
    pixelSize: s.pixelSize,
    method: s.method,
    kernel: s.kernel,
    serpentine: s.serpentine,
    clampError: s.clampError,
    bayerSize: Number(s.bayerSize) as BayerSize,
    strength: s.strength / 100,
    perChannel: s.perChannel,
    palette: paletteSpec(s),
    linearLight: s.linearLight,
    adjust: {
      brightness: s.brightness / 100,
      contrast: s.contrast / 100,
      gamma: gammaValue(s.gamma),
      saturation: s.saturation / 100,
    },
  };
}

const STORAGE_KEY = 'pixel-dither:settings:v2';

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const s = { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>) };
      // A preset that no longer exists falls back to the custom palette.
      if (s.palette.startsWith(PRESET_PREFIX) && !findPreset(s.palette)) s.palette = 'custom';
      return s;
    }
  } catch {
    /* storage unavailable or corrupt: fall back to defaults */
  }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}
