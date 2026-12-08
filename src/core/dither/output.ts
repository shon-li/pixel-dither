import type { RgbaImage } from '../image.ts';
import type { ColorPalette, LevelPalette } from '../palette.ts';

/** Write chosen level indices (1 or 3 per pixel) into an RGBA output image. */
export function writeLevel(out: RgbaImage, pixel: number, channels: 1 | 3, palette: LevelPalette, idx: Uint8Array): void {
  const o = pixel * 4;
  const d = out.data;
  const lv = palette.levelsU8;
  if (channels === 1) {
    const v = lv[idx[0]];
    d[o] = v;
    d[o + 1] = v;
    d[o + 2] = v;
  } else {
    d[o] = lv[idx[0]];
    d[o + 1] = lv[idx[1]];
    d[o + 2] = lv[idx[2]];
  }
  d[o + 3] = 255;
}

/** Write a palette colour into an RGBA output image. */
export function writeColor(out: RgbaImage, pixel: number, palette: ColorPalette, index: number): void {
  const o = pixel * 4;
  const s = index * 3;
  out.data[o] = palette.u8[s];
  out.data[o + 1] = palette.u8[s + 1];
  out.data[o + 2] = palette.u8[s + 2];
  out.data[o + 3] = 255;
}
