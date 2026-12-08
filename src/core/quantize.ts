import { decodeFast, linearToOklab, linearToSrgb, luminance, oklabToLinear, type Vec3 } from './color.ts';
import type { FloatImage } from './image.ts';

export type Rgb8 = [number, number, number];

export const MIN_ADAPTIVE_COLORS = 2;
export const MAX_ADAPTIVE_COLORS = 64;

/** At most this many pixels are sampled (evenly) when building a palette. */
const MAX_SAMPLES = 65536;
const KMEANS_ITERATIONS = 10;

/**
 * Build a palette of up to `count` colours that represents an image well:
 * median cut in OKLab for a starting set, then k-means (Lloyd) refinement in OKLab.
 * Deterministic: the same image and count always give the same palette.
 *
 * `img` is a 3-channel image in the dithering working space (`linearLight` says which).
 * Returns 8-bit sRGB colours sorted dark to light.
 */
export function adaptivePalette(img: FloatImage, count: number, linearLight: boolean): Rgb8[] {
  if (img.channels !== 3) throw new Error('adaptivePalette needs an RGB image');
  const k = Math.max(MIN_ADAPTIVE_COLORS, Math.min(MAX_ADAPTIVE_COLORS, Math.round(count)));
  const pts = samplePoints(img, linearLight);
  const n = pts.length / 3;
  if (n === 0) return [[0, 0, 0], [255, 255, 255]];

  const centroids = medianCut(pts, k);
  kMeans(pts, centroids, KMEANS_ITERATIONS);
  return toSrgbColors(centroids);
}

/** Evenly spaced pixels as OKLab triples. */
function samplePoints(img: FloatImage, linearLight: boolean): Float32Array {
  const total = img.width * img.height;
  const step = Math.max(1, total / MAX_SAMPLES);
  const n = Math.min(total, Math.floor(total / step));
  const out = new Float32Array(n * 3);
  const lab: Vec3 = [0, 0, 0];
  const d = img.data;
  for (let i = 0; i < n; i++) {
    const p = Math.floor(i * step) * 3;
    let r = d[p];
    let g = d[p + 1];
    let b = d[p + 2];
    if (!linearLight) {
      r = decodeFast(r);
      g = decodeFast(g);
      b = decodeFast(b);
    }
    linearToOklab(r, g, b, lab);
    out.set(lab, i * 3);
  }
  return out;
}

interface Box {
  start: number;
  end: number;
  /** Widest axis and its range, cached when the box is made. */
  axis: number;
  range: number;
}

/** Median cut over point indices; returns centroids (OKLab, 3 per colour). */
function medianCut(pts: Float32Array, k: number): Float32Array {
  const n = pts.length / 3;
  const idx = new Uint32Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;

  const makeBox = (start: number, end: number): Box => {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = start; i < end; i++) {
      const o = idx[i] * 3;
      for (let c = 0; c < 3; c++) {
        const v = pts[o + c];
        if (v < lo[c]) lo[c] = v;
        if (v > hi[c]) hi[c] = v;
      }
    }
    let axis = 0;
    for (let c = 1; c < 3; c++) if (hi[c] - lo[c] > hi[axis] - lo[axis]) axis = c;
    return { start, end, axis, range: hi[axis] - lo[axis] };
  };

  const boxes: Box[] = [makeBox(0, n)];
  while (boxes.length < k) {
    // Split the box with the most spread, weighted by how many pixels it holds.
    let best = -1;
    let bestScore = 0;
    for (let b = 0; b < boxes.length; b++) {
      const box = boxes[b];
      const size = box.end - box.start;
      if (size < 2 || box.range <= 1e-6) continue;
      const score = box.range * box.range * size;
      if (score > bestScore) {
        bestScore = score;
        best = b;
      }
    }
    if (best < 0) break; // every box is a single colour

    const box = boxes[best];
    const axis = box.axis;
    const sub = idx.subarray(box.start, box.end);
    sub.sort((a, b) => pts[a * 3 + axis] - pts[b * 3 + axis] || a - b);
    const mid = box.start + ((box.end - box.start) >> 1);
    boxes.splice(best, 1, makeBox(box.start, mid), makeBox(mid, box.end));
  }

  const centroids = new Float32Array(boxes.length * 3);
  boxes.forEach((box, b) => {
    let l = 0;
    let a = 0;
    let bb = 0;
    for (let i = box.start; i < box.end; i++) {
      const o = idx[i] * 3;
      l += pts[o];
      a += pts[o + 1];
      bb += pts[o + 2];
    }
    const cnt = box.end - box.start;
    centroids.set([l / cnt, a / cnt, bb / cnt], b * 3);
  });
  return centroids;
}

/** Lloyd's k-means, refining `centroids` in place. Empty clusters keep their position. */
function kMeans(pts: Float32Array, centroids: Float32Array, iterations: number): void {
  const n = pts.length / 3;
  const k = centroids.length / 3;
  const sums = new Float64Array(k * 3);
  const counts = new Uint32Array(k);
  for (let iter = 0; iter < iterations; iter++) {
    sums.fill(0);
    counts.fill(0);
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const L = pts[o];
      const A = pts[o + 1];
      const B = pts[o + 2];
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const co = c * 3;
        const dl = centroids[co] - L;
        const da = centroids[co + 1] - A;
        const db = centroids[co + 2] - B;
        const d = dl * dl + da * da + db * db;
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      sums[best * 3] += L;
      sums[best * 3 + 1] += A;
      sums[best * 3 + 2] += B;
      counts[best]++;
    }
    let moved = 0;
    for (let c = 0; c < k; c++) {
      if (!counts[c]) continue;
      for (let j = 0; j < 3; j++) {
        const v = sums[c * 3 + j] / counts[c];
        moved = Math.max(moved, Math.abs(v - centroids[c * 3 + j]));
        centroids[c * 3 + j] = v;
      }
    }
    if (moved < 1e-4) break;
  }
}

/** OKLab centroids → unique 8-bit sRGB colours, sorted by luminance. */
function toSrgbColors(centroids: Float32Array): Rgb8[] {
  const rgb: Vec3 = [0, 0, 0];
  const seen = new Set<number>();
  const out: { c: Rgb8; y: number }[] = [];
  for (let i = 0; i < centroids.length; i += 3) {
    oklabToLinear(centroids[i], centroids[i + 1], centroids[i + 2], rgb);
    const lin = rgb.map((v) => Math.min(1, Math.max(0, v))) as Vec3;
    const c = lin.map((v) => Math.round(linearToSrgb(v) * 255)) as Rgb8;
    const key = (c[0] << 16) | (c[1] << 8) | c[2];
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ c, y: luminance(lin[0], lin[1], lin[2]) });
  }
  out.sort((a, b) => a.y - b.y);
  return out.map((o) => o.c);
}
