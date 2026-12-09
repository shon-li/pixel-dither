import { U8_TO_LINEAR } from './color.ts';
import { createFloatImage, createRgbaImage, type FloatImage, type RgbaImage } from './image.ts';

/**
 * Box-average an 8-bit sRGB image down by `factor`, averaging in linear light.
 * Partial blocks at the right/bottom edge average only the pixels they cover.
 * Transparent pixels are composited over white.
 * Returns a 3-channel linear RGB image of size ceil(w/factor) × ceil(h/factor).
 */
export function boxDownscale(src: RgbaImage, factor: number): FloatImage {
  const n = Math.max(1, Math.floor(factor));
  const { width: w, height: h, data: px } = src;
  const ow = Math.ceil(w / n);
  const oh = Math.ceil(h / n);
  const out = createFloatImage(ow, oh, 3);
  const dst = out.data;
  const acc = new Float64Array(ow * 3);

  for (let oy = 0; oy < oh; oy++) {
    acc.fill(0);
    const y0 = oy * n;
    const y1 = Math.min(h, y0 + n);
    for (let y = y0; y < y1; y++) {
      let si = y * w * 4;
      for (let x = 0; x < w; x++, si += 4) {
        const a = px[si + 3] / 255;
        const bg = 1 - a; // white background, linear 1.0
        const ai = ((x / n) | 0) * 3;
        acc[ai] += U8_TO_LINEAR[px[si]] * a + bg;
        acc[ai + 1] += U8_TO_LINEAR[px[si + 1]] * a + bg;
        acc[ai + 2] += U8_TO_LINEAR[px[si + 2]] * a + bg;
      }
    }
    const rows = y1 - y0;
    let di = oy * ow * 3;
    for (let ox = 0; ox < ow; ox++, di += 3) {
      const cols = Math.min(w, ox * n + n) - ox * n;
      const inv = 1 / (rows * cols);
      dst[di] = acc[ox * 3] * inv;
      dst[di + 1] = acc[ox * 3 + 1] * inv;
      dst[di + 2] = acc[ox * 3 + 2] * inv;
    }
  }
  return out;
}

/** A rectangle in source pixel coordinates; may extend past the image edges. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * For each output cell, the source pixels it covers and how much of each.
 * Pixel i covers [i, i + 1). Coordinates past the edge reuse the edge pixel.
 */
function coverage(start: number, span: number, cells: number, size: number): { index: Int32Array; weight: Float32Array; offset: Int32Array } {
  const step = span / cells;
  const index: number[] = [];
  const weight: number[] = [];
  const offset = new Int32Array(cells + 1);
  for (let c = 0; c < cells; c++) {
    offset[c] = index.length;
    const a = start + c * step;
    const b = a + step;
    for (let i = Math.floor(a); i < b; i++) {
      const w = Math.min(b, i + 1) - Math.max(a, i);
      if (w <= 0) continue;
      index.push(Math.max(0, Math.min(size - 1, i)));
      weight.push(w / step);
    }
  }
  offset[cells] = index.length;
  return { index: Int32Array.from(index), weight: Float32Array.from(weight), offset };
}

/**
 * Area-average the part of an 8-bit sRGB image inside `rect` onto a `cols` × `rows` grid,
 * in linear light. Unlike boxDownscale the ratio need not be a whole number, and the
 * rectangle may reach past the edges (the edge pixels are repeated).
 * Transparent pixels are composited over white.
 */
export function areaResample(src: RgbaImage, rect: Rect, cols: number, rows: number): FloatImage {
  const { width: w, height: h, data: px } = src;
  const xs = coverage(rect.x, rect.w, cols, w);
  const ys = coverage(rect.y, rect.h, rows, h);

  // Horizontal pass over the source rows that are used, then a vertical pass.
  const y0 = ys.index.reduce((m, v) => Math.min(m, v), h);
  const y1 = ys.index.reduce((m, v) => Math.max(m, v), 0);
  const usedRows = Math.max(0, y1 - y0 + 1);
  const mid = new Float32Array(usedRows * cols * 3);
  const lin = new Float32Array(w * 3);
  for (let y = y0; y <= y1; y++) {
    let si = y * w * 4;
    for (let x = 0; x < w; x++, si += 4) {
      const a = px[si + 3] / 255;
      const bg = 1 - a;
      lin[x * 3] = U8_TO_LINEAR[px[si]] * a + bg;
      lin[x * 3 + 1] = U8_TO_LINEAR[px[si + 1]] * a + bg;
      lin[x * 3 + 2] = U8_TO_LINEAR[px[si + 2]] * a + bg;
    }
    const mo = (y - y0) * cols * 3;
    for (let c = 0; c < cols; c++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = xs.offset[c]; k < xs.offset[c + 1]; k++) {
        const i = xs.index[k] * 3;
        const wt = xs.weight[k];
        r += lin[i] * wt;
        g += lin[i + 1] * wt;
        b += lin[i + 2] * wt;
      }
      mid[mo + c * 3] = r;
      mid[mo + c * 3 + 1] = g;
      mid[mo + c * 3 + 2] = b;
    }
  }

  const out = createFloatImage(cols, rows, 3);
  const dst = out.data;
  for (let r = 0; r < rows; r++) {
    const d = r * cols * 3;
    for (let k = ys.offset[r]; k < ys.offset[r + 1]; k++) {
      const m = (ys.index[k] - y0) * cols * 3;
      const wt = ys.weight[k];
      for (let i = 0; i < cols * 3; i++) dst[d + i] += mid[m + i] * wt;
    }
  }
  return out;
}

/**
 * How a picture is fitted to a fixed output size (a wallpaper) made of N×N blocks.
 * The picture is scaled to cover the output and centred, cropping what sticks out.
 * When N doesn't divide the output size, the block grid is a little larger than the
 * output and the leftover is trimmed evenly from opposite edges.
 */
export interface Framing {
  /** Output size in pixels. */
  width: number;
  height: number;
  /** Block grid size. */
  cols: number;
  rows: number;
  /** Pixels trimmed from the left and top of the block grid. */
  offsetX: number;
  offsetY: number;
  /** The part of the source that the whole block grid covers. */
  crop: Rect;
}

export function wallpaperFraming(srcW: number, srcH: number, width: number, height: number, pixelSize: number): Framing {
  const n = Math.max(1, Math.floor(pixelSize));
  const cols = Math.ceil(width / n);
  const rows = Math.ceil(height / n);
  const offsetX = Math.floor((cols * n - width) / 2);
  const offsetY = Math.floor((rows * n - height) / 2);
  const s = Math.max(width / srcW, height / srcH); // source pixels → output pixels
  const crop = {
    x: srcW / 2 - (width / 2 + offsetX) / s,
    y: srcH / 2 - (height / 2 + offsetY) / s,
    w: (cols * n) / s,
    h: (rows * n) / s,
  };
  return { width, height, cols, rows, offsetX, offsetY, crop };
}

/**
 * Nearest-neighbour upscale by `factor`, cropped to `outW` × `outH`
 * (pass the original image size so partial edge blocks are trimmed).
 * `offsetX`/`offsetY` skip that many pixels of the enlarged image first, to trim evenly.
 */
export function nearestUpscale(src: RgbaImage, factor: number, outW?: number, outH?: number, offsetX = 0, offsetY = 0): RgbaImage {
  const n = Math.max(1, Math.floor(factor));
  const w = outW ?? src.width * n;
  const h = outH ?? src.height * n;
  const out = createRgbaImage(w, h);
  const s = new Uint32Array(src.data.buffer, src.data.byteOffset, src.width * src.height);
  const d = new Uint32Array(out.data.buffer);
  const row = new Uint32Array(w);
  let lastSy = -1;
  for (let y = 0; y < h; y++) {
    const sy = Math.min(src.height - 1, ((y + offsetY) / n) | 0);
    if (sy !== lastSy) {
      const so = sy * src.width;
      for (let x = 0; x < w; x++) row[x] = s[so + Math.min(src.width - 1, ((x + offsetX) / n) | 0)];
      lastSy = sy;
    }
    d.set(row, y * w);
  }
  return out;
}
