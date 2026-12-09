import { prepare, type Adjustments } from './adjust.ts';
import { bayerMap, type BayerSize } from './dither/bayer.ts';
import { errorDiffusion } from './dither/errorDiffusion.ts';
import type { KernelId } from './dither/kernels.ts';
import { BLUE_NOISE, thresholdDither } from './dither/threshold.ts';
import type { FloatImage, RgbaImage } from './image.ts';
import { buildColorPalette, buildPalette, type Palette, type PaletteSpec } from './palette.ts';
import { adaptivePalette } from './quantize.ts';
import { areaResample, boxDownscale, nearestUpscale, wallpaperFraming, type Framing } from './resample.ts';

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
  /**
   * A fixed output size (e.g. a screen, for a wallpaper), or null to keep the picture's size.
   * With a fixed size the picture is scaled to cover it, centred and cropped.
   */
  output: { width: number; height: number } | null;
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

/** The block grid for these settings: the picture shrunk ÷N, or fitted to the output size. */
function shrink(src: RgbaImage, p: DitherParams): { small: FloatImage; framing: Framing | null } {
  const n = Math.max(1, Math.floor(p.pixelSize));
  if (!p.output) return { small: boxDownscale(src, n), framing: null };
  const framing = wallpaperFraming(src.width, src.height, p.output.width, p.output.height, n);
  return { small: areaResample(src, framing.crop, framing.cols, framing.rows), framing };
}

/** Enlarge the dithered grid ×N and crop it to the source size, or to the output size. */
function enlarge(image: RgbaImage, src: { width: number; height: number }, n: number, framing: Framing | null): RgbaImage {
  if (framing) return nearestUpscale(image, n, framing.width, framing.height, framing.offsetX, framing.offsetY);
  return n === 1 ? image : nearestUpscale(image, n, src.width, src.height);
}

/**
 * Full pipeline: shrink (÷N, or fit to the output size) → adjust → dither → enlarge ×N → crop.
 */
export function runPipeline(src: RgbaImage, p: DitherParams): RgbaImage {
  const n = Math.max(1, Math.floor(p.pixelSize));
  const { small, framing } = shrink(src, p);
  return enlarge(ditherSmall(small, p).image, src, n, framing);
}

export interface RenderResult extends DitherResult {
  /** How the picture was fitted to a fixed output size, or null when it keeps its own size. */
  framing: Framing | null;
}

/**
 * Caches the shrunk image so that changing adjustments, method or palette
 * doesn't repeat it. Only a new source, pixel size or output size invalidates it.
 */
export class PipelineCache {
  private source: RgbaImage | null = null;
  private smallKey = '';
  private small: { small: FloatImage; framing: Framing | null } | null = null;

  setSource(src: RgbaImage): void {
    this.source = src;
    this.small = null;
    this.smallKey = '';
  }

  get hasSource(): boolean {
    return this.source !== null;
  }

  get sourceSize(): { width: number; height: number } | null {
    return this.source ? { width: this.source.width, height: this.source.height } : null;
  }

  /** Dithered block grid (for display, which scales it up with CSS). */
  renderSmall(p: DitherParams): RenderResult {
    if (!this.source) throw new Error('No source image');
    const n = Math.max(1, Math.floor(p.pixelSize));
    const key = `${n}|${p.output ? `${p.output.width}x${p.output.height}` : ''}`;
    if (this.smallKey !== key || !this.small) {
      this.small = shrink(this.source, p);
      this.smallKey = key;
    }
    return { ...ditherSmall(this.small.small, p), framing: this.small.framing };
  }

  /** Full-size result: enlarged with nearest neighbour and cropped. */
  renderFull(p: DitherParams): RgbaImage {
    if (!this.source) throw new Error('No source image');
    const n = Math.max(1, Math.floor(p.pixelSize));
    const { image, framing } = this.renderSmall(p);
    return enlarge(image, this.source, n, framing);
  }
}
