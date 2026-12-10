import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { decodeHeif, isHeif, isImageFile } from '../src/heic.ts';

const fixture = (name: string) => new Blob([readFileSync(new URL(`./fixtures/${name}`, import.meta.url))]);

/** An ftyp box with the given major brand and compatible brands. */
function ftyp(major: string, compatible: string[]): Blob {
  const brands = [major, '\0\0\0\0', ...compatible].join('');
  const size = 8 + brands.length;
  return new Blob([new Uint8Array([0, 0, 0, size]), 'ftyp', brands, 'rest of file']);
}

beforeAll(() => {
  // Node has no ImageData; a minimal stand-in is enough for decodeHeif.
  globalThis.ImageData ??= class {
    data: Uint8ClampedArray;
    constructor(public width: number, public height: number) {
      this.data = new Uint8ClampedArray(width * height * 4);
    }
  } as unknown as typeof ImageData;
});

describe('isHeif', () => {
  it('spots HEIC by its major or a compatible brand', async () => {
    expect(await isHeif(ftyp('heic', ['mif1']))).toBe(true);
    expect(await isHeif(ftyp('MiHE', ['mif1', 'miaf']))).toBe(true);
    expect(await isHeif(fixture('gradient-300x200.heic'))).toBe(true);
  });

  it('rejects other ISO files and non-ISO files', async () => {
    expect(await isHeif(ftyp('avif', ['mif1', 'miaf']))).toBe(false);
    expect(await isHeif(ftyp('isom', ['mp41']))).toBe(false);
    expect(await isHeif(new Blob(['\x89PNG\r\n\x1a\n........']))).toBe(false);
    expect(await isHeif(new Blob([]))).toBe(false);
  });
});

describe('isImageFile', () => {
  it('accepts image types and untyped .heic/.heif names', () => {
    expect(isImageFile(new File([], 'a.png', { type: 'image/png' }))).toBe(true);
    expect(isImageFile(new File([], 'IMG_0001.HEIC'))).toBe(true);
    expect(isImageFile(new File([], 'b.heif'))).toBe(true);
    expect(isImageFile(new File([], 'notes.txt', { type: 'text/plain' }))).toBe(false);
  });
});

describe('decodeHeif', () => {
  it('decodes to RGBA at full size', async () => {
    const img = await decodeHeif(fixture('gradient-300x200.heic'));
    expect([img.width, img.height]).toEqual([300, 200]);
    // Red rises left to right, green top to bottom (lossy, so roughly).
    const at = (x: number, y: number) => Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));
    const [r0, g0, , a0] = at(0, 0);
    const [r1, g1] = at(299, 199);
    expect(r0).toBeLessThan(20);
    expect(g0).toBeLessThan(20);
    expect(a0).toBe(255);
    expect(r1).toBeGreaterThan(230);
    expect(g1).toBeGreaterThan(230);
  }, 20_000);

  it('applies the stored rotation', async () => {
    const img = await decodeHeif(fixture('gradient-rotated.heic'));
    expect([img.width, img.height]).toEqual([200, 300]);
  }, 20_000);
});
