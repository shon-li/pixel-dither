/** One error-diffusion target: offset (dx, dy) from the current pixel and its weight. */
export interface KernelTap {
  dx: number;
  dy: number;
  w: number;
}

export interface Kernel {
  name: string;
  /** Taps with weights already normalised to sum to 1 (or less, for lossy kernels like Atkinson). */
  taps: KernelTap[];
}

function kernel(name: string, divisor: number, taps: [number, number, number][]): Kernel {
  return { name, taps: taps.map(([dx, dy, w]) => ({ dx, dy, w: w / divisor })) };
}

/**
 * Error-diffusion kernels as [dx, dy, weight] rows relative to the current pixel.
 * Adding a kernel is just adding an entry here; the UI lists them automatically.
 */
export const KERNELS = {
  'floyd-steinberg': kernel('Floyd–Steinberg', 16, [
    [1, 0, 7],
    [-1, 1, 3], [0, 1, 5], [1, 1, 1],
  ]),
  // Diffuses only 6/8 of the error: lighter, higher-contrast look, loses detail in extremes.
  atkinson: kernel('Atkinson', 8, [
    [1, 0, 1], [2, 0, 1],
    [-1, 1, 1], [0, 1, 1], [1, 1, 1],
    [0, 2, 1],
  ]),
  'jarvis-judice-ninke': kernel('Jarvis–Judice–Ninke', 48, [
    [1, 0, 7], [2, 0, 5],
    [-2, 1, 3], [-1, 1, 5], [0, 1, 7], [1, 1, 5], [2, 1, 3],
    [-2, 2, 1], [-1, 2, 3], [0, 2, 5], [1, 2, 3], [2, 2, 1],
  ]),
  stucki: kernel('Stucki', 42, [
    [1, 0, 8], [2, 0, 4],
    [-2, 1, 2], [-1, 1, 4], [0, 1, 8], [1, 1, 4], [2, 1, 2],
    [-2, 2, 1], [-1, 2, 2], [0, 2, 4], [1, 2, 2], [2, 2, 1],
  ]),
  burkes: kernel('Burkes', 32, [
    [1, 0, 8], [2, 0, 4],
    [-2, 1, 2], [-1, 1, 4], [0, 1, 8], [1, 1, 4], [2, 1, 2],
  ]),
  sierra: kernel('Sierra', 32, [
    [1, 0, 5], [2, 0, 3],
    [-2, 1, 2], [-1, 1, 4], [0, 1, 5], [1, 1, 4], [2, 1, 2],
    [-1, 2, 2], [0, 2, 3], [1, 2, 2],
  ]),
  'sierra-2row': kernel('Sierra two-row', 16, [
    [1, 0, 4], [2, 0, 3],
    [-2, 1, 1], [-1, 1, 2], [0, 1, 3], [1, 1, 2], [2, 1, 1],
  ]),
  'sierra-lite': kernel('Sierra Lite', 4, [
    [1, 0, 2],
    [-1, 1, 1], [0, 1, 1],
  ]),
} satisfies Record<string, Kernel>;

export type KernelId = keyof typeof KERNELS;
