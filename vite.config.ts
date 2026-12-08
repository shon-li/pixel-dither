import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset paths, so the built site works from any folder,
  // e.g. https://shon.li/pixel-dither/ on GitHub Pages.
  base: './',
  worker: { format: 'es' },
  test: { environment: 'node' },
});
