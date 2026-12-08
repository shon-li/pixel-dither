/** A float image with 1 (gray) or 3 (RGB) interleaved channels. */
export interface FloatImage {
  width: number;
  height: number;
  channels: 1 | 3;
  data: Float32Array;
}

/** Minimal RGBA 8-bit image, structurally compatible with ImageData. */
export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export function createFloatImage(width: number, height: number, channels: 1 | 3): FloatImage {
  return { width, height, channels, data: new Float32Array(width * height * channels) };
}

export function createRgbaImage(width: number, height: number): RgbaImage {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}
