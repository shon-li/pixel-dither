// Void-and-cluster blue-noise threshold map generation (Ulichney, 1993).
// Self-contained (no imports) so the generator script can run it directly with Node.

/** Small deterministic PRNG (mulberry32). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generate a size×size blue-noise rank map: each value 0 … size²−1 appears exactly once.
 * Threshold for a pixel is (rank + 0.5) / size².
 */
export function voidAndCluster(size: number, sigma = 1.5, seed = 1): Uint16Array {
  const n = size * size;
  const rand = mulberry32(seed);

  // Toroidal Gaussian energy kernel indexed by wrapped offset (dx, dy).
  const lut = new Float64Array(n);
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      const ox = Math.min(dx, size - dx);
      const oy = Math.min(dy, size - dy);
      lut[dy * size + dx] = Math.exp(-(ox * ox + oy * oy) / (2 * sigma * sigma));
    }
  }

  const energy = new Float64Array(n);
  const addEnergy = (pattern: Uint8Array, e: Float64Array, p: number, sign: number) => {
    pattern[p] = sign > 0 ? 1 : 0;
    const px = p % size;
    const py = (p / size) | 0;
    for (let y = 0; y < size; y++) {
      const ry = ((y - py + size) % size) * size;
      const row = y * size;
      for (let x = 0; x < size; x++) e[row + x] += sign * lut[ry + ((x - px + size) % size)];
    }
  };
  const tightestCluster = (pattern: Uint8Array, e: Float64Array) => {
    let best = -1;
    let bestE = -Infinity;
    for (let i = 0; i < n; i++) if (pattern[i] && e[i] > bestE) (bestE = e[i]), (best = i);
    return best;
  };
  const largestVoid = (pattern: Uint8Array, e: Float64Array) => {
    let best = -1;
    let bestE = Infinity;
    for (let i = 0; i < n; i++) if (!pattern[i] && e[i] < bestE) (bestE = e[i]), (best = i);
    return best;
  };

  // Initial binary pattern: ~10% random points, then relax until stable.
  const proto = new Uint8Array(n);
  const ones = Math.max(1, Math.floor(n / 10));
  let placed = 0;
  while (placed < ones) {
    const p = Math.floor(rand() * n);
    if (!proto[p]) {
      addEnergy(proto, energy, p, 1);
      placed++;
    }
  }
  for (let iter = 0; iter < n * 4; iter++) {
    const c = tightestCluster(proto, energy);
    addEnergy(proto, energy, c, -1);
    const v = largestVoid(proto, energy);
    addEnergy(proto, energy, v, 1);
    if (v === c) break;
  }

  const rank = new Uint16Array(n);

  // Phase 1: remove points from the prototype, tightest cluster first.
  {
    const pat = proto.slice();
    const e = energy.slice();
    for (let r = ones - 1; r >= 0; r--) {
      const c = tightestCluster(pat, e);
      addEnergy(pat, e, c, -1);
      rank[c] = r;
    }
  }

  // Phases 2 and 3: fill the largest void until every pixel is ranked.
  // (Filling the largest void of the 1s is equivalent to Ulichney's phase 3,
  // which fills the tightest cluster of the 0s, because the energies sum to a constant.)
  {
    const pat = proto.slice();
    const e = energy.slice();
    for (let r = ones; r < n; r++) {
      const v = largestVoid(pat, e);
      addEnergy(pat, e, v, 1);
      rank[v] = r;
    }
  }

  return rank;
}
