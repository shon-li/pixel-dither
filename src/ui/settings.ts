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
  gamma: number; // 0.25 … 4, 1 = unchanged
  saturation: number; // 0 … 200 (%)
  /** 'fit' fits the window; '1' and '2' show 1 or 2 screen pixels per picture pixel. */
  zoom: 'fit' | '1' | '2';
  compare: boolean;
  /** 'image' keeps the picture's size; 'custom' uses outputWidth × outputHeight; else a screen preset id. */
  outputSize: string;
  outputWidth: number;
  outputHeight: number;
  /** With a fixed output size: fill it (cropping) or fit the whole picture in (with bars). */
  outputFit: 'fill' | 'fit';
  /** Enlarges the picture beyond the fill or fit size, 1 … 4. */
  outputScale: number;
  /** Where the picture sits, 0 … 1 on each axis (0.5 = centred); set by dragging it. */
  outputAlignX: number;
  outputAlignY: number;
  /** Bar colour for Fit: the palette's darkest or lightest colour. */
  outputBars: 'dark' | 'light';
}

export const DEFAULT_SETTINGS: Settings = {
  pixelSize: 4,
  method: 'blue-noise',
  kernel: 'floyd-steinberg',
  strength: 100,
  serpentine: true,
  clampError: true,
  bayerSize: '8',
  perChannel: false,
  linearLight: false,
  palette: 'adaptive',
  levels: 2,
  adaptiveColors: 16,
  customPalette: '#1a1c2c #5d275d #b13e53 #ef7d57 #ffcd75 #a7f070 #38b764 #257179 #29366f #3b5dc9 #41a6f6 #73eff7 #f4f4f4 #94b0c2 #566c86 #333c57',
  brightness: 0,
  contrast: 0,
  gamma: 1,
  saturation: 100,
  zoom: 'fit',
  compare: false,
  outputSize: 'image',
  outputWidth: 3840,
  outputHeight: 2160,
  outputFit: 'fill',
  outputScale: 1,
  outputAlignX: 0.5,
  outputAlignY: 0.5,
  outputBars: 'dark',
};

/** Output sizes are limited to what browsers can safely hold in a canvas. */
export const OUTPUT_MIN = 16;
export const OUTPUT_MAX = 8192;

export interface ScreenPreset {
  id: string;
  label: string;
  width: number;
  height: number;
}

/** Common screens, at their native pixel sizes. */
export const SCREEN_PRESETS: ScreenPreset[] = [
  { id: '4k', label: '4K UHD', width: 3840, height: 2160 },
  { id: '5k', label: '5K', width: 5120, height: 2880 },
  { id: '1440p', label: 'QHD 1440p', width: 2560, height: 1440 },
  { id: '1080p', label: 'Full HD 1080p', width: 1920, height: 1080 },
  { id: 'ultrawide', label: 'Ultrawide', width: 3440, height: 1440 },
  { id: 'imac-24', label: 'iMac 24″', width: 4480, height: 2520 },
  { id: 'mba-13', label: 'MacBook Air 13″', width: 2560, height: 1664 },
  { id: 'mba-15', label: 'MacBook Air 15″', width: 2880, height: 1864 },
  { id: 'mbp-14', label: 'MacBook Pro 14″', width: 3024, height: 1964 },
  { id: 'mbp-16', label: 'MacBook Pro 16″', width: 3456, height: 2234 },
  { id: 'iphone-61', label: 'iPhone 6.1″', width: 1179, height: 2556 },
  { id: 'iphone-63', label: 'iPhone 6.3″', width: 1206, height: 2622 },
  { id: 'iphone-69', label: 'iPhone 6.9″', width: 1320, height: 2868 },
];

/** This device's screen in real pixels (CSS size × pixel ratio). */
export function thisScreen(): { width: number; height: number } {
  const r = window.devicePixelRatio || 1;
  return { width: Math.round(window.screen.width * r), height: Math.round(window.screen.height * r) };
}

/** The fixed output size the settings ask for, or null to keep the picture's own size. */
export function resolveOutput(s: Settings): { width: number; height: number } | null {
  if (s.outputSize === 'image') return null;
  if (s.outputSize === 'screen') return thisScreen();
  const preset = SCREEN_PRESETS.find((p) => p.id === s.outputSize);
  if (preset) return { width: preset.width, height: preset.height };
  return { width: s.outputWidth, height: s.outputHeight };
}

/** More blocks than this (16.8 million) take too long and too much memory to draw. */
export const MAX_BLOCKS = 4096 * 4096;

/** How many blocks these settings make from a picture of this size. */
export function blockCount(s: Settings, picture: { width: number; height: number }): number {
  const out = resolveOutput(s) ?? picture;
  const n = Math.max(1, Math.floor(s.pixelSize));
  return Math.ceil(out.width / n) * Math.ceil(out.height / n);
}

/** Greatest common divisor. */
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** Block sizes from 1 to `max` that divide both sides exactly. */
export function exactBlockSizes(width: number, height: number, max: number): number[] {
  const g = gcd(width, height);
  return Array.from({ length: max }, (_, i) => i + 1).filter((n) => g % n === 0);
}

export const MAX_LEVELS = { bw: 2, gray: 16, rgb: 8 } as const;

/** Whether the palette is a list of colours typed or chosen by the user (custom or preset). */
export const isColorList = (palette: Settings['palette']): boolean => palette === 'custom' || palette.startsWith(PRESET_PREFIX);

/** Hex text for the current colour-list palette (the preset's colours, or the custom text). */
export function colorListText(s: Settings): string {
  return findPreset(s.palette)?.colors ?? s.customPalette;
}


function paletteSpec(s: Settings): PaletteSpec {
  const p = s.palette;
  if (p === 'bw' || p === 'gray' || p === 'rgb') return { kind: p, levels: Math.min(s.levels, MAX_LEVELS[p]) };
  if (p === 'adaptive') return { kind: 'adaptive', count: s.adaptiveColors };
  return { kind: 'custom', colors: parseHexPalette(colorListText(s)).colors };
}

/** The output size with the picture's framing, or null to keep the picture's size. */
export function outputParams(s: Settings): DitherParams['output'] {
  const size = resolveOutput(s);
  if (!size) return null;
  return {
    ...size,
    fit: s.outputFit,
    scale: s.outputScale,
    alignX: s.outputAlignX,
    alignY: s.outputAlignY,
    bars: s.outputBars,
  };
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
    output: outputParams(s),
    adjust: {
      brightness: s.brightness / 100,
      contrast: s.contrast / 100,
      gamma: s.gamma,
      saturation: s.saturation / 100,
    },
  };
}

const STORAGE_KEY = 'pixel-dither:settings:v3';
/** v2 stored gamma as a log-scale slider position (−100 … 100, gamma = 4^(v/100)). */
const STORAGE_KEY_V2 = 'pixel-dither:settings:v2';

function readStored(): Partial<Settings> | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw) return JSON.parse(raw) as Partial<Settings>;
  const old = localStorage.getItem(STORAGE_KEY_V2);
  if (!old) return null;
  const s = JSON.parse(old) as Partial<Settings>;
  if (typeof s.gamma === 'number') s.gamma = Math.round(Math.pow(4, s.gamma / 100) * 20) / 20;
  return s;
}

export function loadSettings(): Settings {
  try {
    const stored = readStored();
    if (stored) {
      const s = { ...DEFAULT_SETTINGS, ...stored };
      // A preset that no longer exists falls back to the custom palette.
      if (s.palette.startsWith(PRESET_PREFIX) && !findPreset(s.palette)) s.palette = 'custom';
      if (s.outputSize !== 'image' && s.outputSize !== 'custom' && s.outputSize !== 'screen' && !SCREEN_PRESETS.some((p) => p.id === s.outputSize)) {
        s.outputSize = 'image';
      }
      if (s.zoom !== 'fit' && s.zoom !== '1' && s.zoom !== '2') s.zoom = s.zoom === '4' ? '2' : 'fit';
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
