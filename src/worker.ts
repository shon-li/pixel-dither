/// <reference lib="webworker" />
import { zipSync } from 'fflate';
import type { RgbaImage } from './core/image.ts';
import { PipelineCache, runPipeline, type DitherParams } from './core/pipeline.ts';
import { decodeHeif, isHeif } from './heic.ts';
import type { FromWorker, ToWorker } from './protocol.ts';

const cache = new PipelineCache();
const post = (msg: FromWorker, transfer: Transferable[] = []) =>
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, transfer);

async function encodePng(img: RgbaImage): Promise<Blob> {
  const canvas = new OffscreenCanvas(img.width, img.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  ctx.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}

async function decode(file: File): Promise<RgbaImage> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch (err) {
    // Browsers other than Safari can't decode HEIC themselves.
    if (await isHeif(file)) return decodeHeif(file);
    throw err;
  }
  try {
    const canvas = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas is not available');
    ctx.drawImage(bmp, 0, 0);
    return ctx.getImageData(0, 0, bmp.width, bmp.height);
  } finally {
    bmp.close();
  }
}

/** "name.png" → "name-2.png", "name-3.png", … until unused. */
function uniqueName(name: string, taken: Set<string>): string {
  let candidate = name;
  for (let i = 2; taken.has(candidate); i++) candidate = name.replace(/(\.[^.]+)?$/, `-${i}$1`);
  taken.add(candidate);
  return candidate;
}

async function runBatch(id: number, files: File[], names: string[], params: DitherParams): Promise<void> {
  const entries: Record<string, Uint8Array> = {};
  const taken = new Set<string>();
  const failed: string[] = [];
  for (let i = 0; i < files.length; i++) {
    post({ type: 'batchProgress', id, done: i, total: files.length, current: files[i].name });
    try {
      const out = runPipeline(await decode(files[i]), params);
      const png = await encodePng(out);
      entries[uniqueName(names[i], taken)] = new Uint8Array(await png.arrayBuffer());
    } catch {
      failed.push(files[i].name);
    }
  }
  post({ type: 'batchProgress', id, done: files.length, total: files.length, current: '' });
  // PNGs are already compressed, so store them without recompressing.
  const zip = zipSync(entries, { level: 0 });
  const blob = new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
  post({ type: 'batchDone', id, blob, count: Object.keys(entries).length, failed });
}

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  try {
    switch (msg.type) {
      case 'load': {
        cache.setSource({ width: msg.width, height: msg.height, data: msg.pixels });
        post({ type: 'loaded', id: msg.id });
        break;
      }
      case 'render': {
        const { image, colors, framing } = cache.renderSmall(msg.params);
        const pixelSize = Math.max(1, Math.floor(msg.params.pixelSize));
        post(
          { type: 'rendered', id: msg.id, width: image.width, height: image.height, pixelSize, pixels: image.data, colors, framing },
          [image.data.buffer],
        );
        break;
      }
      case 'export': {
        const blob = await encodePng(cache.renderFull(msg.params));
        post({ type: 'exported', id: msg.id, blob });
        break;
      }
      case 'batch': {
        await runBatch(msg.id, msg.files, msg.names, msg.params);
        break;
      }
    }
  } catch (err) {
    post({ type: 'error', id: msg.id, message: err instanceof Error ? err.message : String(err) });
  }
};
