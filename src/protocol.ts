import type { DitherParams } from './core/pipeline.ts';
import type { Framing } from './core/resample.ts';

export type ToWorker =
  | { type: 'load'; id: number; width: number; height: number; pixels: Uint8ClampedArray }
  | { type: 'render'; id: number; params: DitherParams }
  | { type: 'export'; id: number; params: DitherParams }
  /** Dither every file with the same settings and return one zip. `names` are the output file names. */
  | { type: 'batch'; id: number; files: File[]; names: string[]; params: DitherParams };

export type FromWorker =
  | { type: 'loaded'; id: number }
  | {
      type: 'rendered';
      id: number;
      width: number;
      height: number;
      pixelSize: number;
      pixels: Uint8ClampedArray;
      /** Palette colours used (flat 8-bit sRGB) for colour-list palettes, else null. */
      colors: Uint8Array | null;
      /** How the picture was fitted to a fixed output size, or null. */
      framing: Framing | null;
      ms: number;
    }
  | { type: 'exported'; id: number; blob: Blob }
  | { type: 'batchProgress'; id: number; done: number; total: number; current: string }
  | { type: 'batchDone'; id: number; blob: Blob; count: number; failed: string[] }
  | { type: 'error'; id: number; message: string };
