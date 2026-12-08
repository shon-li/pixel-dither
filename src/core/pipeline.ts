import { prepare, type Adjustments } from './adjust.ts';
import { bayerMap, type BayerSize } from './dither/bayer.ts';
import { errorDiffusion } from './dither/errorDiffusion.ts';
import type { KernelId } from './dither/kernels.ts';
import { BLUE_NOISE, thresholdDither } from './dither/threshold.ts';
import type { FloatImage, RgbaImage } from './image.ts';
import { buildColorPalette, buildPalette, type Palette, type PaletteSpec } from './palette.ts';
import { adaptivePalette } from './quantize.ts';
import { boxDownscale, nearestUpscale } from './resample.ts';

export type MethodId = 'error-diffusion' | 'blue-noise' | 'bayer';

export interface DitherParams {
  pixelSize: number;
  method: MethodId;
  kernel: KernelId;
  serpentine: boolean;
  /** Error diffusion only: clamp value + error to [0, 1] before quantising. */
  clampError: boolean;
  /** Bayer only: matrix size. */
  bayerSize: BayerSize;
  /** 0 … 1, shared by all methods. */
  strength: number;
  /** Blue noise with RGB levels only: shift the map per channel. */
  perChannel: boolean;
  palette: PaletteSpec;
  /** Dither in linear light rather than on sRGB-encoded values. */
  linearLight: boolean;
  adjust: Adjustments;
}

export interface DitherResult {
  image: RgbaImage;
  /** The colours used, for colour-list palettes (custom, preset, adaptive), as flat 8-bit sRGB. */
  colors: Uint8Array | null;
}

/** Turn a palette spec into a palette, picking colours from the (adjusted) image if adaptive. */
function resolvePalette(spec: PaletteSpec, work: () => FloatImage, linearLight: boolean): Palette {
  if (spec.kind === 'adaptive') return buildColorPalette(adaptivePalette(work(), spec.count, linearLight), linearLight);
  return buildPalette(spec, linearLight);
}

/** Dither an already-downscaled linear image. Returns the small (unscaled) result. */
export function ditherSmall(small: FloatImage, p: DitherParams): DitherResult {
  const mono = p.palette.kind === 'bw' || p.palette.kind === 'gray';
  const work = prepare(small, p.adjust, { mono, linearLight: p.linearLight });
  const palette = resolvePalette(p.palette, () => work, p.linearLight);
  let image: RgbaImage;
  if (p.method === 'blue-noise') {
    image = thresholdDither(work, palette, BLUE_NOISE, { strength: p.strength, perChannel: p.perChannel });
  } else if (p.method === 'bayer') {
    image = thresholdDither(work, palette, bayerMap(p.bayerSize), { strength: p.strength, perChannel: false });
  } else {
    image = errorDiffusion(work, palette, {
      kernel: p.kernel,
      serpentine: p.serpentine,
      strength: p.strength,
      clampError: p.clampError,
    });
  }
  return { image, colors: palette.type === 'colors' ? palette.u8 : null };
}

/**
 * Full pipeline: downscale ÷N → adjust → dither → upscale ×N (cropped to the source size).
 */
export function runPipeline(src: RgbaImage, p: DitherParams): RgbaImage {
  const n = Math.max(1, Math.floor(p.pixelSize));
  const { image } = ditherSmall(boxDownscale(src, n), p);
  return n === 1 ? image : nearestUpscale(image, n, src.width, src.height);
}

/**
 * Caches the downscaled image so that changing adjustments, method or palette
 * doesn't repeat the downscale. Only a new source or pixel size invalidates it.
 */
export class PipelineCache {
  private source: RgbaImage | null = null;
  private smallFor = -1;
  private small: FloatImage | null = null;

  setSource(src: RgbaImage): void {
    this.source = src;
    this.small = null;
    this.smallFor = -1;
  }

  get hasSource(): boolean {
    return this.source !== null;
  }

  get sourceSize(): { width: number; height: number } | null {
    return this.source ? { width: this.source.width, height: this.source.height } : null;
  }

  /** Dithered image at the reduced size (for display, which scales it up with CSS). */
  renderSmall(p: DitherParams): DitherResult {
    if (!this.source) throw new Error('No source image');
    const n = Math.max(1, Math.floor(p.pixelSize));
    if (this.smallFor !== n || !this.small) {
      this.small = boxDownscale(this.source, n);
      this.smallFor = n;
    }
    return ditherSmall(this.small, p);
  }

  /** Full-size result, upscaled with nearest neighbour and cropped to the source size. */
  renderFull(p: DitherParams): RgbaImage {
    if (!this.source) throw new Error('No source image');
    const n = Math.max(1, Math.floor(p.pixelSize));
    const { image } = this.renderSmall(p);
    return n === 1 ? image : nearestUpscale(image, n, this.source.width, this.source.height);
  }
}
