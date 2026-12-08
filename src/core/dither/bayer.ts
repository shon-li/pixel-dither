import { rankMapToThresholds, type ThresholdMap } from './threshold.ts';

export const BAYER_SIZES = [2, 4, 8, 16] as const;
export type BayerSize = (typeof BAYER_SIZES)[number];

/** Bayer index matrix of size n×n (n a power of two): ranks 0 … n²−1. */
export function bayerRanks(n: number): Uint16Array {
  if (n < 2 || (n & (n - 1)) !== 0) throw new Error('Bayer size must be a power of two ≥ 2');
  let size = 1;
  let m = new Uint16Array([0]);
  while (size < n) {
    const next = new Uint16Array(size * 2 * size * 2);
    const s2 = size * 2;
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const v = m[y * size + x] * 4;
        next[y * s2 + x] = v;
        next[y * s2 + x + size] = v + 2;
        next[(y + size) * s2 + x] = v + 3;
        next[(y + size) * s2 + x + size] = v + 1;
      }
    m = next;
    size = s2;
  }
  return m;
}

const cache = new Map<number, ThresholdMap>();

export function bayerMap(n: BayerSize): ThresholdMap {
  let map = cache.get(n);
  if (!map) {
    map = rankMapToThresholds(bayerRanks(n), n);
    cache.set(n, map);
  }
  return map;
}
