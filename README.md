# Pixel Dither

A browser tool that turns pictures into pixelated, dithered art. Pick a pixel size, a dithering method and a palette, and see the result live.

**Try it: https://shon.li/pixel-dither/**

![Pixel Dither: blue-noise dithering with a 16-colour palette, compared with the original](docs/screenshot.jpg)

Everything runs in your browser. Images are never uploaded anywhere.

## Features

- **Pixel size 1–16.** The picture is shrunk by that factor, dithered, then enlarged with crisp, square blocks.
- **Error diffusion** with 8 kernels: Floyd–Steinberg, Atkinson, Jarvis–Judice–Ninke, Stucki, Burkes, Sierra, Sierra two-row and Sierra Lite. Options for serpentine scanning, strength and error clamping.
- **Blue noise** dithering using a 64×64 void-and-cluster threshold map, for an even, grain-like texture.
- **Bayer** ordered dithering with 2×2 to 16×16 matrices, for the classic cross-hatch look.
- **Palettes**
  - Black & white, grayscale levels, or RGB levels per channel
  - Your own hex colours, or a palette file (`.gpl`, `.hex`, Paint.NET `.txt`)
  - 18 built-in presets: retro hardware (CGA, EGA, VGA, Commodore 64, ZX Spectrum, green LCD), pixel-art palettes, monochrome and print styles
  - An **adaptive** palette of 2–64 colours picked from the image itself
- **Wallpapers:** pick an output size (4K, 5K, 1440p, MacBook and iPhone screens, this screen, or any width × height) and get a pixel-perfect PNG of exactly that size. **Fill** covers the screen; **Fit** shows the whole picture, with bars in the palette's darkest or lightest colour. Scale the picture up, drag it (or use the arrow keys) to choose where it sits, and pick an **Exact Fit** pixel size so whole blocks fill the screen with nothing trimmed. View it at 1× to see it one screen pixel per pixel.
- **Adjustments:** brightness, contrast, gamma and saturation.
- **Compare** the result with the original using a draggable split view.
- **Opens** PNG, JPEG, WebP, GIF, AVIF and **HEIC/HEIF** (iPhone photos) in any modern browser.
- **Export** a full-size PNG, or **batch** process several images into one zip.

## Getting started

You need [Node.js](https://nodejs.org/) 22.12 or newer.

```bash
git clone https://github.com/shon-li/pixel-dither.git
cd pixel-dither
npm install
npm run dev
```

Then open the address it prints (usually http://localhost:5173). Drop an image on the page, paste one, or use **Open Image…** in the control panel (top right). **Sample Picture** loads a built-in test picture.

To build a static site you can host anywhere:

```bash
npm run build
```

The result is in `dist/`. Every push to `main` is tested, built and published to GitHub Pages by [.github/workflows/pages.yml](.github/workflows/pages.yml).

| Command | What it does |
|---|---|
| `npm run dev` | Start the development server |
| `npm run build` | Type-check and build the static site into `dist/` |
| `npm test` | Run the test suite (Vitest) |
| `npm run typecheck` | Type-check only |
| `npm run gen:bluenoise` | Regenerate the blue-noise texture |

## How it works

```
decode → shrink ÷N → adjust → dither → enlarge ×N → PNG
```

1. **Shrink.** Each N×N block becomes one pixel, averaged in linear light so bright details don't turn muddy. With a fixed output size, the picture is first scaled to cover it and centred; if N doesn't divide the size, the extra is trimmed evenly from opposite edges.
2. **Adjust.** Brightness, contrast and gamma work on sRGB values. Saturation scales chroma in [OKLab](https://bottosson.github.io/posts/oklab/), so lightness stays the same and boosted colours keep their hue when they hit the edge of the gamut.
3. **Dither.**
   - Level palettes (gray or RGB levels) are dithered per channel.
   - Colour palettes are matched by perceptual distance in OKLab.
   - Blue noise and Bayer use Knoll's pattern dithering for colour palettes, so the local average stays close to the original.
   - An optional switch dithers in linear light instead of sRGB.
4. **Enlarge** with nearest-neighbour scaling, then crop back to the original size.

The shrunk image is cached, so changing the method, palette or adjustments only repeats steps 2–4. Processing runs in a Web Worker, so the page stays responsive.

## Project layout

```
src/
  core/            image processing, no browser APIs (tested in Node)
    pipeline.ts    the steps above
    resample.ts    shrink and enlarge
    adjust.ts      brightness, contrast, gamma, saturation
    color.ts       sRGB ↔ linear, OKLab
    palette.ts     palettes, colour matching, palette-file parsing
    presets.ts     built-in palettes
    quantize.ts    adaptive palette (median cut + k-means)
    dither/        error diffusion, kernels, threshold maps, Bayer, blue noise
  worker.ts        runs the pipeline off the main thread, PNG export, batch zip
  main.ts          page controls
  heic.ts          HEIC/HEIF decoding for browsers that can't (loads libheif on demand)
  ui/              control panel (DialKit), settings and the sample picture
tests/             Vitest tests for the core
scripts/           blue-noise texture generator
```

## Credits

- Controls: [DialKit](https://www.dialkit.dev) (MIT).
- HEIC decoding: [libheif](https://github.com/strukturag/libheif) via [libheif-js](https://github.com/catdad-experiments/libheif-js) (LGPL-3.0), shipped unmodified as a separate file that loads only when a HEIC needs it.
- Blue noise: R. Ulichney, *The void-and-cluster method for dither array generation* (1993).
- Colour-palette ordered dithering: Thomas Knoll's pattern dithering algorithm.
- OKLab colour space: Björn Ottosson.
- Palettes: Commodore 64 colours as measured by Philip “Pepto” Timmermann; PICO-8 palette by Lexaloffle; Sweetie 16 by GrafxKid.

## License

[MIT](LICENSE)
