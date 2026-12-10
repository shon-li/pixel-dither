// HEIC/HEIF support. Safari decodes these itself; other browsers can't, so when the browser's own
// decoder fails on a HEIC file we fall back to libheif (WebAssembly). It is loaded only then, as its
// own chunk, so the app's normal download doesn't grow.

import type { Libheif } from 'libheif-js/libheif-wasm/libheif-bundle.mjs';

/** ftyp brands used by HEIC/HEIF still images. */
const HEIF_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']);

/** Whether a file looks like an image we can open: an image type, or a .heic/.heif name (some systems give these no type). */
export function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || /\.(heic|heif)$/i.test(file.name);
}

/** Whether the bytes start with an ISO-BMFF ftyp box naming a HEIF brand. */
export async function isHeif(blob: Blob): Promise<boolean> {
  const head = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
  if (head.length < 16 || String.fromCharCode(...head.subarray(4, 8)) !== 'ftyp') return false;
  // AVIF shares the HEIF container (and its mif1 brand), but libheif here can't decode it.
  const major = String.fromCharCode(...head.subarray(8, 12));
  if (major === 'avif' || major === 'avis') return false;
  const size = Math.min(head.length, (head[0] << 24) | (head[1] << 16) | (head[2] << 8) | head[3]);
  // The major brand, then the compatible brands after the minor version.
  for (let i = 8; i + 4 <= size; i += i === 8 ? 8 : 4) {
    if (HEIF_BRANDS.has(String.fromCharCode(...head.subarray(i, i + 4)))) return true;
  }
  return false;
}

let lib: Promise<Libheif> | null = null;

function loadLib(): Promise<Libheif> {
  lib ??= import('libheif-js/libheif-wasm/libheif-bundle.mjs').then((m) => m.default());
  // A failed load (offline, say) can be retried later.
  lib.catch(() => (lib = null));
  return lib;
}

/** Decodes the primary image of a HEIC/HEIF file to RGBA, with its rotation and mirroring applied. */
export async function decodeHeif(blob: Blob): Promise<ImageData> {
  const [libheif, bytes] = await Promise.all([loadLib(), blob.arrayBuffer()]);
  const images = new libheif.HeifDecoder().decode(new Uint8Array(bytes));
  try {
    const image = images.find((i) => i.is_primary()) ?? images[0];
    if (!image) throw new Error('No image in this HEIF file');
    const width = image.get_width();
    const height = image.get_height();
    const out = new ImageData(width, height);
    await new Promise<void>((resolve, reject) =>
      image.display(out, (shown) => (shown ? resolve() : reject(new Error('HEIF decoding failed')))),
    );
    return out;
  } finally {
    for (const i of images) i.free();
  }
}
