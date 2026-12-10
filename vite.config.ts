import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset paths, so the built site works from any folder,
  // e.g. https://shon.li/pixel-dither/ on GitHub Pages.
  base: './',
  worker: { format: 'es' },
  // The HEIC decoder (libheif, ~2 MB) is its own chunk, loaded only when a HEIC file needs it.
  build: { chunkSizeWarningLimit: 2100 },
  test: { environment: 'node' },
});
