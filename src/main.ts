import { KERNELS } from './core/dither/kernels.ts';
import { MAX_CUSTOM_COLORS, formatHexPalette, parseHexPalette, parsePaletteText } from './core/palette.ts';
import { PRESET_PREFIX, findPreset } from './core/presets.ts';
import type { FromWorker, ToWorker } from './protocol.ts';
import type { Rgb8 } from './core/quantize.ts';
import { createPanel } from './ui/panel.ts';
import { makeSampleImage } from './ui/sample.ts';
import { DEFAULT_SETTINGS, MAX_LEVELS, colorListText, isColorList, loadSettings, saveSettings, toParams, type Settings } from './ui/settings.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const send = (msg: ToWorker, transfer: Transferable[] = []) => worker.postMessage(msg, transfer);

const settings: Settings = loadSettings();
if (!(settings.kernel in KERNELS)) settings.kernel = DEFAULT_SETTINGS.kernel;

const stage = $<HTMLElement>('stage');
const frame = $<HTMLElement>('frame');
const view = $<HTMLCanvasElement>('view');
const viewCtx = view.getContext('2d')!;
const orig = $<HTMLCanvasElement>('orig');
const origCtx = orig.getContext('2d')!;
const divider = $<HTMLElement>('divider');
const empty = $<HTMLElement>('empty');
const fileInput = $<HTMLInputElement>('file');
const paletteFile = $<HTMLInputElement>('palette-file');
const batchFiles = $<HTMLInputElement>('batch-files');

// ---------- Control panel ----------

const statusEl = $<HTMLElement>('status');
const noteEl = $<HTMLElement>('note');
const batchBar = $<HTMLProgressElement>('batch-bar');

const panel = createPanel(settings, {
  changed(keys) {
    if (keys.includes('palette')) clampLevels();
    batchNote = null;
    onSettingsChanged(!keys.every((k) => VIEW_ONLY.has(k)));
  },
  action(a) {
    switch (a) {
      case 'open':
        return fileInput.click();
      case 'sample':
        return loadImageData(makeSampleImage(), 'sample');
      case 'loadPaletteFile':
        return paletteFile.click();
      case 'copyToCustom':
        return copyAdaptive();
      case 'resetAdjustments':
        settings.brightness = DEFAULT_SETTINGS.brightness;
        settings.contrast = DEFAULT_SETTINGS.contrast;
        settings.gamma = DEFAULT_SETTINGS.gamma;
        settings.saturation = DEFAULT_SETTINGS.saturation;
        panel.sync();
        return onSettingsChanged();
      case 'download':
        return startDownload();
      case 'batch':
        if (batchWorker) {
          endBatch();
          batchNote = { text: 'Batch cancelled.', warn: false };
          return updateNote();
        }
        return batchFiles.click();
    }
  },
  openChange: () => requestAnimationFrame(() => updatePanelSpace()),
});

const VIEW_ONLY = new Set<keyof Settings>(['zoom', 'compare']);

/** Keep the levels setting within what the current palette allows. */
function clampLevels(): void {
  const p = settings.palette;
  const max = p === 'gray' || p === 'rgb' ? MAX_LEVELS[p] : 16;
  if (settings.levels > max) settings.levels = max;
}

// Keep the picture clear of the floating panel while it is open (on wide screens).
const panelBox = () => panel.element.querySelector<HTMLElement>('.dialkit-panel-inner');
// Uses layout sizes, not the on-screen box: DialKit animates opening and closing with transforms.
const PANEL_INSET = 16; // DialKit places the panel 16px from the window's corner.
function updatePanelSpace(): void {
  const box = panelBox();
  const open = !!box && box.dataset.collapsed !== 'true' && window.innerWidth > 720;
  stage.style.setProperty('--panel-space', open ? `${box.offsetWidth + PANEL_INSET}px` : '0px');
  layout();
}
new ResizeObserver(() => updatePanelSpace()).observe(document.body);
const watchPanel = () => {
  const box = panelBox();
  if (!box) return requestAnimationFrame(watchPanel);
  new ResizeObserver(() => updatePanelSpace()).observe(box);
  new MutationObserver(() => updatePanelSpace()).observe(box, { attributes: true, attributeFilter: ['data-collapsed'] });
};
watchPanel();

// ---------- Messages under the picture ----------

/** A batch message, shown until the settings next change. */
let batchNote: { text: string; warn: boolean } | null = null;

/** Hints about the current colour list: problems with it, or who made the preset. */
function paletteNote(): { text: string; warn: boolean } | null {
  if (!isColorList(settings.palette)) return null;
  const { colors, invalid } = parseHexPalette(colorListText(settings));
  const problems: string[] = [];
  if (!colors.length) problems.push('No valid colours — using black and white.');
  if (invalid.length) problems.push(`Ignored: ${invalid.slice(0, 4).join(', ')}${invalid.length > 4 ? '…' : ''}`);
  if (colors.length > MAX_CUSTOM_COLORS) problems.push(`Only the first ${MAX_CUSTOM_COLORS} colours are used.`);
  if (problems.length) return { text: problems.join(' '), warn: true };
  const credit = findPreset(settings.palette)?.credit;
  return credit ? { text: `Palette: ${credit}`, warn: false } : null;
}

function updateNote(): void {
  const note = batchNote ?? paletteNote();
  noteEl.textContent = note?.text ?? '';
  noteEl.classList.toggle('warn', !!note?.warn);
}

function onSettingsChanged(rerender = true): void {
  frame.classList.toggle('comparing', settings.compare);
  updateNote();
  saveSettings(settings);
  if (rerender) requestRender();
  else layout();
}

// Load a palette file (.gpl, .hex, Paint.NET .txt) into the custom palette.
paletteFile.addEventListener('change', async () => {
  const f = paletteFile.files?.[0];
  paletteFile.value = '';
  if (!f) return;
  const { colors } = parsePaletteText(await f.text());
  if (!colors.length) {
    noteEl.textContent = `No colours found in “${f.name}”.`;
    noteEl.classList.add('warn');
    return;
  }
  settings.palette = 'custom';
  settings.customPalette = formatHexPalette(colors);
  panel.sync();
  onSettingsChanged();
});

// ---------- Adaptive palette ----------

let adaptiveColors: Rgb8[] = [];

function showAdaptiveColors(flat: Uint8Array | null): void {
  if (!flat) return;
  adaptiveColors = [];
  for (let i = 0; i < flat.length; i += 3) adaptiveColors.push([flat[i], flat[i + 1], flat[i + 2]]);
  panel.setAdaptiveColors(adaptiveColors);
}

// Keep the colours picked for this image as an editable custom palette.
function copyAdaptive(): void {
  if (!adaptiveColors.length) return;
  settings.customPalette = formatHexPalette(adaptiveColors);
  settings.palette = 'custom';
  panel.sync();
  onSettingsChanged();
}

// ---------- Before / after compare ----------

let split = 0.5;
function setSplit(v: number): void {
  split = Math.max(0, Math.min(1, v));
  frame.style.setProperty('--split', `${split * 100}%`);
  divider.setAttribute('aria-valuenow', String(Math.round(split * 100)));
}
setSplit(0.5);

frame.addEventListener('pointerdown', (e) => {
  if (!settings.compare) return;
  frame.setPointerCapture(e.pointerId);
  const move = (ev: PointerEvent) => {
    const r = frame.getBoundingClientRect();
    setSplit((ev.clientX - r.left) / r.width);
  };
  move(e);
  const up = () => {
    frame.removeEventListener('pointermove', move);
    frame.removeEventListener('pointerup', up);
    frame.removeEventListener('pointercancel', up);
  };
  frame.addEventListener('pointermove', move);
  frame.addEventListener('pointerup', up);
  frame.addEventListener('pointercancel', up);
});
divider.addEventListener('keydown', (e) => {
  const step = e.shiftKey ? 0.1 : 0.02;
  if (e.key === 'ArrowLeft') setSplit(split - step);
  else if (e.key === 'ArrowRight') setSplit(split + step);
  else return;
  e.preventDefault();
});

// ---------- Rendering (latest request wins) ----------

let seq = 0;
let loadId = -1;
let busy = false;
let pending = false;
let source: { width: number; height: number; name: string } | null = null;
let rendered: { width: number; height: number; pixelSize: number } | null = null;
let exportId = -1;
let exporting = false;

function requestRender(): void {
  if (!source) return;
  if (busy) {
    pending = true;
    return;
  }
  busy = true;
  send({ type: 'render', id: ++seq, params: toParams(settings) });
}

function finishRender(): void {
  busy = false;
  if (pending) {
    pending = false;
    requestRender();
  }
}

function resetDownloadButton(): void {
  exporting = false;
}

worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const msg = e.data;
  switch (msg.type) {
    case 'loaded':
      break;
    case 'rendered': {
      if (msg.id > loadId && source) {
        view.width = msg.width;
        view.height = msg.height;
        viewCtx.putImageData(new ImageData(msg.pixels as Uint8ClampedArray<ArrayBuffer>, msg.width, msg.height), 0, 0);
        rendered = { width: msg.width, height: msg.height, pixelSize: msg.pixelSize };
        showAdaptiveColors(settings.palette === 'adaptive' ? msg.colors : null);
        frame.hidden = false;
        empty.hidden = true;
        layout();
        statusEl.textContent = `${source.width}×${source.height} → ${msg.width}×${msg.height} · ${msg.ms.toFixed(0)} ms`;
      }
      finishRender();
      break;
    }
    case 'exported': {
      if (msg.id !== exportId) break;
      resetDownloadButton();
      statusEl.textContent = `Saved ${exportName()}`;
      const url = URL.createObjectURL(msg.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = exportName();
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      break;
    }
    case 'error':
      statusEl.textContent = `Error: ${msg.message}`;
      if (msg.id === exportId) resetDownloadButton();
      else if (msg.id !== loadId) finishRender();
      break;
  }
};

function layout(): void {
  if (!source || !rendered) return;
  let scale: number;
  if (settings.zoom === 'fit') {
    const cs = getComputedStyle(stage);
    const availW = Math.max(1, stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
    const availH = Math.max(1, stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom));
    scale = Math.min(availW / source.width, availH / source.height);
  } else {
    scale = Number(settings.zoom);
  }
  const n = rendered.pixelSize;
  frame.style.width = `${source.width * scale}px`;
  frame.style.height = `${source.height * scale}px`;
  orig.style.width = frame.style.width;
  orig.style.height = frame.style.height;
  // Includes any partial edge block; the frame crops it, as the export does.
  view.style.width = `${rendered.width * n * scale}px`;
  view.style.height = `${rendered.height * n * scale}px`;
}

new ResizeObserver(() => layout()).observe(stage);

// ---------- Loading ----------

function loadImageData(img: ImageData, name: string): void {
  source = { width: img.width, height: img.height, name };
  rendered = null;
  // Keep a copy on screen for the compare view before handing the pixels to the worker.
  orig.width = img.width;
  orig.height = img.height;
  origCtx.putImageData(img, 0, 0);
  loadId = ++seq;
  const pixels = img.data;
  send({ type: 'load', id: loadId, width: img.width, height: img.height, pixels }, [pixels.buffer]);
  statusEl.textContent = `Loaded ${img.width}×${img.height}…`;
  requestRender();
}

async function loadBlob(blob: Blob, name: string): Promise<void> {
  try {
    const bmp = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    loadImageData(ctx.getImageData(0, 0, canvas.width, canvas.height), name);
  } catch {
    statusEl.textContent = `Couldn't read “${name}” as an image.`;
  }
}

function baseName(name: string): string {
  return name.replace(/\.[^.]+$/, '') || 'image';
}

/** Output file name for a source image, describing the current settings. */
function outputName(sourceName: string): string {
  const method =
    settings.method === 'blue-noise' ? 'bluenoise' : settings.method === 'bayer' ? `bayer${settings.bayerSize}` : settings.kernel;
  const palette = settings.palette === 'adaptive' ? `adaptive${settings.adaptiveColors}` : settings.palette.replace(PRESET_PREFIX, '');
  return `${baseName(sourceName)}-${method}-${palette}-${settings.pixelSize}px.png`;
}

function exportName(): string {
  return outputName(source?.name ?? 'image');
}

fileInput.addEventListener('change', () => {
  const f = fileInput.files?.[0];
  if (f) void loadBlob(f, f.name);
  fileInput.value = '';
});

window.addEventListener('paste', (e) => {
  if (e.target instanceof Node && panel.element.contains(e.target)) return;
  const item = Array.from(e.clipboardData?.items ?? []).find((i) => i.type.startsWith('image/'));
  const f = item?.getAsFile();
  if (f) void loadBlob(f, 'pasted');
});

let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  stage.classList.add('dragging');
});
window.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) {
    dragDepth = 0;
    stage.classList.remove('dragging');
  }
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  stage.classList.remove('dragging');
  const f = Array.from(e.dataTransfer?.files ?? []).find((file) => file.type.startsWith('image/'));
  if (f) void loadBlob(f, f.name);
});

// ---------- Batch ----------

// Batches run in their own worker so the preview stays responsive, and so Cancel can stop one instantly.
let batchWorker: Worker | null = null;

function endBatch(): void {
  batchWorker?.terminate();
  batchWorker = null;
  batchBar.hidden = true;
  panel.setBatchRunning(false);
}

function startBatch(files: File[]): void {
  if (!files.length || batchWorker) return;
  batchWorker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  panel.setBatchRunning(true);
  batchBar.hidden = false;
  batchBar.value = 0;
  const showBatch = (text: string, warn = false) => {
    batchNote = { text, warn };
    updateNote();
  };
  showBatch(`Starting ${files.length} images…`);
  const names = files.map((f) => outputName(f.name));
  batchWorker.onmessage = (e: MessageEvent<FromWorker>) => {
    const msg = e.data;
    if (msg.type === 'batchProgress') {
      batchBar.value = msg.done / msg.total;
      showBatch(msg.current ? `Batch ${msg.done + 1} of ${msg.total}: ${msg.current}` : 'Making the zip…');
    } else if (msg.type === 'batchDone') {
      endBatch();
      const url = URL.createObjectURL(msg.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `pixel-dither-${msg.count}-images.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      showBatch(
        `Batch done: ${msg.count} of ${files.length} images.` +
          (msg.failed.length ? ` Couldn't read: ${msg.failed.slice(0, 3).join(', ')}${msg.failed.length > 3 ? '…' : ''}` : ''),
        msg.failed.length > 0,
      );
    } else if (msg.type === 'error') {
      endBatch();
      showBatch(`Batch failed: ${msg.message}`, true);
    }
  };
  batchWorker.postMessage({ type: 'batch', id: 1, files, names, params: toParams(settings) } satisfies ToWorker);
}

batchFiles.addEventListener('change', () => {
  const files = Array.from(batchFiles.files ?? []).filter((f) => f.type.startsWith('image/'));
  batchFiles.value = '';
  startBatch(files);
});

function startDownload(): void {
  if (!source) {
    statusEl.textContent = 'Open an image first.';
    return;
  }
  if (exporting) return;
  exporting = true;
  exportId = ++seq;
  statusEl.textContent = 'Preparing the PNG…';
  send({ type: 'export', id: exportId, params: toParams(settings) });
}

clampLevels();
panel.sync();
onSettingsChanged(false);
