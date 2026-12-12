import { KERNELS } from './core/dither/kernels.ts';
import { MAX_CUSTOM_COLORS, formatHexPalette, parseHexPalette, parsePaletteText } from './core/palette.ts';
import { PRESET_PREFIX, findPreset } from './core/presets.ts';
import type { FromWorker, ToWorker } from './protocol.ts';
import type { Rgb8 } from './core/quantize.ts';
import { createPanel } from './ui/panel.ts';
import { makeSampleImage } from './ui/sample.ts';
import type { Framing } from './core/resample.ts';
import {
  DEFAULT_SETTINGS,
  MAX_BLOCKS,
  MAX_LEVELS,
  blockCount,
  colorListText,
  isColorList,
  loadSettings,
  resolveOutput,
  saveSettings,
  toParams,
  type Settings,
} from './ui/settings.ts';
import { decodeHeif, isHeif, isImageFile } from './heic.ts';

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
      case 'resetFraming':
        settings.outputScale = DEFAULT_SETTINGS.outputScale;
        settings.outputAlignX = DEFAULT_SETTINGS.outputAlignX;
        settings.outputAlignY = DEFAULT_SETTINGS.outputAlignY;
        panel.sync();
        return onSettingsChanged();
      case 'loadPaletteFile':
        return paletteFile.click();
      case 'copyToCustom':
        return copyAdaptive();
      case 'resetAdjustments':
        resetAdjustments();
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
  openChange() {
    requestAnimationFrame(() => updatePanelSpace());
    // DialKit animates the panel's size; measure again once that has finished.
    const animations = panelBox()?.getAnimations() ?? [];
    void Promise.allSettled(animations.map((x) => x.finished)).then(() => updatePanelSpace());
  },
  notice(text) {
    inputNote = text ? { text, warn: true } : null;
    updateNote();
  },
});

const VIEW_ONLY = new Set<keyof Settings>(['zoom', 'compare']);

/** Put brightness, contrast, gamma and saturation back to their defaults. */
function resetAdjustments(): void {
  settings.brightness = DEFAULT_SETTINGS.brightness;
  settings.contrast = DEFAULT_SETTINGS.contrast;
  settings.gamma = DEFAULT_SETTINGS.gamma;
  settings.saturation = DEFAULT_SETTINGS.saturation;
}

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

type Note = { text: string; warn: boolean };
/** A batch message, shown until the settings next change. */
let batchNote: Note | null = null;
/** A problem with something typed into the panel. */
let inputNote: Note | null = null;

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

/** For a fixed output size: a too-small picture, and how to move it. (Exact fits are in the panel.) */
function wallpaperNotes(): Note[] {
  const out = resolveOutput(settings);
  if (!out) return [];
  const { width: w, height: h } = out;
  const n = settings.pixelSize;
  const notes: Note[] = [];
  if (source) {
    const fill = Math.max(w / source.width, h / source.height);
    const fit = Math.min(w / source.width, h / source.height);
    const scale = (settings.outputFit === 'fit' ? fit : fill) * settings.outputScale;
    if (scale > n) notes.push({ text: 'The picture has fewer pixels than there are blocks, so it will look soft.', warn: true });
    if (canMove()) notes.push({ text: 'Drag the picture to choose where it sits.', warn: false });
  }
  return notes;
}

/** Whether the settings make too many blocks to draw; nothing is rendered until they change. */
function tooManyBlocks(): boolean {
  return !!source && blockCount(settings, source) > MAX_BLOCKS;
}

function blocksNote(): Note | null {
  if (!source || !tooManyBlocks()) return null;
  const millions = (blockCount(settings, source) / 1e6).toFixed(0);
  return { text: `That's ${millions} million blocks, too many to draw. Choose a larger pixel size or a smaller output size.`, warn: true };
}

function updateNote(): void {
  const palette = paletteNote();
  const notes = [batchNote, inputNote, blocksNote(), ...wallpaperNotes(), palette].filter((n): n is Note => n !== null);
  noteEl.replaceChildren(
    ...notes.map((n) => {
      const line = document.createElement('span');
      line.textContent = n.text;
      if (n.warn) line.className = 'warn';
      return line;
    }),
  );
}

function onSettingsChanged(rerender = true): void {
  frame.classList.toggle('comparing', settings.compare);
  updateMoveCursor();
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
    inputNote = { text: `No colours found in “${f.name}”.`, warn: true };
    updateNote();
    return;
  }
  inputNote = null;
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
let rendered: { width: number; height: number; pixelSize: number; framing: Framing | null } | null = null;
let exportId = -1;
let exporting = false;

/** Shows "Rendering…" when a render takes a while, so a slow one doesn't look stuck. */
let slowTimer = 0;

function requestRender(): void {
  if (!source) return;
  if (tooManyBlocks()) {
    statusEl.textContent = 'Not drawn: too many blocks.';
    return;
  }
  if (busy) {
    pending = true;
    return;
  }
  busy = true;
  send({ type: 'render', id: ++seq, params: toParams(settings) });
  clearTimeout(slowTimer);
  slowTimer = window.setTimeout(() => {
    if (busy) statusEl.textContent = 'Rendering…';
  }, 500);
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
        rendered = { width: msg.width, height: msg.height, pixelSize: msg.pixelSize, framing: msg.framing };
        showAdaptiveColors(settings.palette === 'adaptive' ? msg.colors : null);
        frame.hidden = false;
        empty.hidden = true;
        layout();
        updateMoveCursor();
        updateNote();
        const f = msg.framing;
        statusEl.textContent = f
          ? `${source.width}×${source.height} → ${f.cols}×${f.rows} blocks → ${f.width}×${f.height}`
          : `${source.width}×${source.height} → ${msg.width}×${msg.height}`;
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
  const f = rendered.framing;
  const outW = f ? f.width : source.width;
  const outH = f ? f.height : source.height;
  let scale: number;
  if (settings.zoom === 'fit') {
    const cs = getComputedStyle(stage);
    const availW = Math.max(1, stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
    const availH = Math.max(1, stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom));
    scale = Math.min(availW / outW, availH / outH);
  } else {
    // 1× is one screen pixel per picture pixel (real pixels, not CSS pixels).
    scale = Number(settings.zoom) / (window.devicePixelRatio || 1);
  }
  layoutScale = scale;
  const n = rendered.pixelSize;
  const px = (v: number) => `${v}px`;
  frame.style.width = px(outW * scale);
  frame.style.height = px(outH * scale);
  // The block grid may be a little larger than the output (partial edge blocks);
  // the frame crops it, as the export does.
  view.style.width = px(rendered.width * n * scale);
  view.style.height = px(rendered.height * n * scale);
  // While the picture is dragged, slide the last render along until the next one arrives.
  const shift = dragShift(f);
  view.style.left = px(f ? (shift.x - f.offsetX) * scale : 0);
  view.style.top = px(f ? (shift.y - f.offsetY) * scale : 0);
  if (f) {
    // Place the original so the part the picture blocks were made from lines up with them.
    const k = (f.pic.cols * n * scale) / f.crop.w;
    orig.style.width = px(source.width * k);
    orig.style.height = px(source.height * k);
    orig.style.left = px((f.pic.col * n - f.offsetX + shift.x) * scale - f.crop.x * k);
    orig.style.top = px((f.pic.row * n - f.offsetY + shift.y) * scale - f.crop.y * k);
  } else {
    orig.style.width = frame.style.width;
    orig.style.height = frame.style.height;
    orig.style.left = orig.style.top = '0px';
  }
}

new ResizeObserver(() => layout()).observe(stage);

// ---------- Framing a wallpaper: drag the picture ----------

/** Screen pixels per output pixel in the last layout. */
let layoutScale = 1;

/** Where the picture would sit (output pixels) with the current alignment, using the last render's sizes. */
function pictureAt(f: Framing): { x: number; y: number } {
  return { x: (f.width - f.picture.w) * settings.outputAlignX, y: (f.height - f.picture.h) * settings.outputAlignY };
}

/** How far the picture has been dragged since the last render, in output pixels. */
function dragShift(f: Framing | null): { x: number; y: number } {
  if (!f) return { x: 0, y: 0 };
  const at = pictureAt(f);
  return { x: at.x - f.picture.x, y: at.y - f.picture.y };
}

/** Whether the picture can be moved: a fixed output size it doesn't exactly match. */
function canMove(): boolean {
  const f = rendered?.framing;
  return !!f && resolveOutput(settings) !== null && (Math.abs(f.width - f.picture.w) > 0.5 || Math.abs(f.height - f.picture.h) > 0.5);
}

/** Move the picture by (dx, dy) output pixels from where alignment (ax, ay) puts it. */
function movePicture(ax: number, ay: number, dx: number, dy: number): void {
  const f = rendered?.framing;
  if (!f) return;
  const align = (a: number, d: number, room: number) => (Math.abs(room) < 0.5 ? a : Math.max(0, Math.min(1, a + d / room)));
  const nx = align(ax, dx, f.width - f.picture.w);
  const ny = align(ay, dy, f.height - f.picture.h);
  if (nx === settings.outputAlignX && ny === settings.outputAlignY) return;
  settings.outputAlignX = nx;
  settings.outputAlignY = ny;
  layout();
  requestRender();
}

/** After moving: save, and let the panel offer Re-centre. */
function settleMove(): void {
  saveSettings(settings);
  panel.sync();
  updateNote();
}

function updateMoveCursor(): void {
  const movable = canMove() && !settings.compare;
  frame.classList.toggle('movable', movable);
  frame.tabIndex = movable ? 0 : -1;
  frame.setAttribute('aria-label', movable ? 'Picture position: drag, or use the arrow keys' : '');
}

frame.addEventListener('pointerdown', (e) => {
  if (settings.compare || !canMove() || e.button !== 0) return;
  e.preventDefault();
  frame.setPointerCapture(e.pointerId);
  frame.classList.add('moving');
  const start = { x: e.clientX, y: e.clientY, ax: settings.outputAlignX, ay: settings.outputAlignY };
  const move = (ev: PointerEvent) =>
    movePicture(start.ax, start.ay, (ev.clientX - start.x) / layoutScale, (ev.clientY - start.y) / layoutScale);
  const up = () => {
    frame.classList.remove('moving');
    frame.removeEventListener('pointermove', move);
    frame.removeEventListener('pointerup', up);
    frame.removeEventListener('pointercancel', up);
    settleMove();
  };
  frame.addEventListener('pointermove', move);
  frame.addEventListener('pointerup', up);
  frame.addEventListener('pointercancel', up);
});

// Arrow keys move the picture by one block (Shift: ten).
frame.addEventListener('keydown', (e) => {
  if (e.target !== frame || settings.compare || !canMove()) return;
  const step = settings.pixelSize * (e.shiftKey ? 10 : 1);
  const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
  if (!d) return;
  e.preventDefault();
  movePicture(settings.outputAlignX, settings.outputAlignY, d[0], d[1]);
  settleMove();
});

// ---------- Loading ----------

function loadImageData(img: ImageData, name: string): void {
  source = { width: img.width, height: img.height, name };
  rendered = null;
  // Where the last picture was dragged to means nothing for a new one: start centred.
  settings.outputAlignX = DEFAULT_SETTINGS.outputAlignX;
  settings.outputAlignY = DEFAULT_SETTINGS.outputAlignY;
  // Adjustments tuned for the last picture rarely suit a new one.
  resetAdjustments();
  saveSettings(settings);
  panel.setSourceSize({ width: img.width, height: img.height });
  updateNote();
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
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(blob);
  } catch {
    // Browsers other than Safari can't decode HEIC themselves.
    if (await isHeif(blob).catch(() => false)) return loadHeif(blob, name);
    statusEl.textContent = `Couldn't read “${name}” as an image.`;
    return;
  }
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  loadImageData(ctx.getImageData(0, 0, canvas.width, canvas.height), name);
}

async function loadHeif(blob: Blob, name: string): Promise<void> {
  statusEl.textContent = `Decoding HEIC “${name}”…`;
  try {
    loadImageData(await decodeHeif(blob), name);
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
  const out = resolveOutput(settings);
  const size = out ? `-${out.width}x${out.height}` : '';
  return `${baseName(sourceName)}-${method}-${palette}-${settings.pixelSize}px${size}.png`;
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
  const f = Array.from(e.dataTransfer?.files ?? []).find(isImageFile);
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
  const files = Array.from(batchFiles.files ?? []).filter(isImageFile);
  batchFiles.value = '';
  startBatch(files);
});

function startDownload(): void {
  if (!source) {
    statusEl.textContent = 'Open an image first.';
    return;
  }
  if (exporting || tooManyBlocks()) return; // the message box already says why
  exporting = true;
  exportId = ++seq;
  statusEl.textContent = 'Preparing the PNG…';
  send({ type: 'export', id: exportId, params: toParams(settings) });
}

clampLevels();
panel.sync();
onSettingsChanged(false);
