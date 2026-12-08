import { KERNELS, type KernelId } from './core/dither/kernels.ts';
import { MAX_CUSTOM_COLORS, formatHexPalette, parseHexPalette, parsePaletteText } from './core/palette.ts';
import { PRESETS, PRESET_PREFIX, findPreset } from './core/presets.ts';
import type { FromWorker, ToWorker } from './protocol.ts';
import { makeSampleImage } from './ui/sample.ts';
import {
  DEFAULT_SETTINGS,
  MAX_LEVELS,
  colorListText,
  gammaValue,
  isColorList,
  loadSettings,
  saveSettings,
  toParams,
  type Settings,
} from './ui/settings.ts';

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
const statusEl = $<HTMLElement>('status');
const downloadBtn = $<HTMLButtonElement>('download');
const fileInput = $<HTMLInputElement>('file');
const customInput = $<HTMLTextAreaElement>('customPalette');

// Fill the kernel list from the kernel table.
const kernelSelect = $<HTMLSelectElement>('kernel');
for (const [id, k] of Object.entries(KERNELS)) kernelSelect.add(new Option(k.name, id));

// Add the built-in palettes to the palette list, grouped.
const paletteSelect = $<HTMLSelectElement>('palette');
const groups = new Map<string, HTMLOptGroupElement>();
for (const preset of PRESETS) {
  let group = groups.get(preset.group);
  if (!group) {
    group = document.createElement('optgroup');
    group.label = preset.group;
    groups.set(preset.group, group);
    paletteSelect.append(group);
  }
  const count = parseHexPalette(preset.colors).colors.length;
  group.append(new Option(`${preset.name} · ${count}`, PRESET_PREFIX + preset.id));
}

// ---------- Controls ----------

type NumKey = 'pixelSize' | 'strength' | 'levels' | 'adaptiveColors' | 'brightness' | 'contrast' | 'gamma' | 'saturation';
type BoolKey = 'serpentine' | 'clampError' | 'perChannel' | 'linearLight' | 'compare';
type SelectKey = 'method' | 'kernel' | 'bayerSize' | 'palette' | 'zoom';

const signed = (v: number) => (v > 0 ? `+${v}` : `${v}`);
const formatters: Record<NumKey, (v: number) => string> = {
  pixelSize: (v) => `${v} px`,
  strength: (v) => `${v}%`,
  levels: (v) => `${v}`,
  adaptiveColors: (v) => `${v}`,
  brightness: signed,
  contrast: signed,
  gamma: (v) => gammaValue(v).toFixed(2),
  saturation: (v) => `${v}%`,
};

const numKeys = Object.keys(formatters) as NumKey[];
const boolKeys: BoolKey[] = ['serpentine', 'clampError', 'perChannel', 'linearLight', 'compare'];
const selectKeys: SelectKey[] = ['method', 'kernel', 'bayerSize', 'palette', 'zoom'];
/** Settings that only affect the view, not the dithered result. */
const viewOnly = new Set<keyof Settings>(['zoom', 'compare']);

function syncControls(): void {
  for (const k of numKeys) {
    $<HTMLInputElement>(k).value = String(settings[k]);
    $<HTMLOutputElement>(`${k}-out`).textContent = formatters[k](settings[k]);
  }
  for (const k of boolKeys) $<HTMLInputElement>(k).checked = settings[k];
  for (const k of selectKeys) $<HTMLSelectElement>(k).value = settings[k];
  customInput.value = colorListText(settings);
  updateVisibility();
  updateCustomPalettePreview();
}

function updateVisibility(): void {
  const listHas = (list: string | undefined, v: string) => (list ?? '').split(/\s+/).includes(v);
  document.querySelectorAll<HTMLElement>('[data-method]').forEach((el) => {
    el.classList.toggle('is-hidden', !listHas(el.dataset.method, settings.method));
  });
  const paletteGroup = settings.palette.startsWith(PRESET_PREFIX) ? 'preset' : settings.palette;
  document.querySelectorAll<HTMLElement>('[data-palette]').forEach((el) => {
    el.classList.toggle('is-hidden', !listHas(el.dataset.palette, paletteGroup));
  });
  const color = settings.palette === 'rgb' || settings.palette === 'adaptive' || isColorList(settings.palette);
  document.querySelectorAll<HTMLElement>('[data-needs]').forEach((el) => {
    const ok = el.dataset.needs === 'color' ? color : settings.palette === 'rgb';
    el.classList.toggle('is-disabled', !ok);
    el.title = ok ? '' : el.dataset.needs === 'color' ? 'Has no effect with a grayscale palette' : 'Only for the RGB levels palette';
  });

  const levels = $<HTMLInputElement>('levels');
  const p = settings.palette;
  const max = p === 'gray' || p === 'rgb' ? MAX_LEVELS[p] : 16;
  levels.max = String(max);
  if (settings.levels > max) {
    settings.levels = max;
    levels.value = String(max);
    $<HTMLOutputElement>('levels-out').textContent = String(max);
  }
  frame.classList.toggle('comparing', settings.compare);
}

function updateCustomPalettePreview(): void {
  const { colors, invalid } = parseHexPalette(colorListText(settings));
  const preset = findPreset(settings.palette);
  $<HTMLElement>('preset-credit').textContent = preset?.credit ?? '';
  const swatches = $<HTMLElement>('swatches');
  swatches.replaceChildren(
    ...colors.slice(0, MAX_CUSTOM_COLORS).map(([r, g, b]) => {
      const s = document.createElement('span');
      s.style.background = `rgb(${r} ${g} ${b})`;
      return s;
    }),
  );
  $<HTMLOutputElement>('custom-count').textContent = `${Math.min(colors.length, MAX_CUSTOM_COLORS)} colours`;
  const msg = $<HTMLElement>('custom-msg');
  const problems: string[] = [];
  if (!colors.length) problems.push('No valid colours — using black and white.');
  if (invalid.length) problems.push(`Ignored: ${invalid.slice(0, 4).join(', ')}${invalid.length > 4 ? '…' : ''}`);
  if (colors.length > MAX_CUSTOM_COLORS) problems.push(`Only the first ${MAX_CUSTOM_COLORS} are used.`);
  msg.textContent =
    problems.join(' ') ||
    (preset ? 'Edit the colours to make your own custom palette from this one.' : 'Separate with spaces, commas or new lines.');
  msg.classList.toggle('warn', problems.length > 0);
}

function onSettingsChanged(rerender = true): void {
  updateVisibility();
  saveSettings(settings);
  if (rerender) requestRender();
  else layout();
}

for (const k of numKeys) {
  const input = $<HTMLInputElement>(k);
  input.addEventListener('input', () => {
    settings[k] = Number(input.value);
    $<HTMLOutputElement>(`${k}-out`).textContent = formatters[k](settings[k]);
    onSettingsChanged();
  });
  // Double-click a slider to reset it.
  input.addEventListener('dblclick', () => {
    settings[k] = DEFAULT_SETTINGS[k];
    syncControls();
    onSettingsChanged();
  });
}
for (const k of boolKeys) {
  const input = $<HTMLInputElement>(k);
  input.addEventListener('change', () => {
    settings[k] = input.checked;
    onSettingsChanged(!viewOnly.has(k));
  });
}
for (const k of selectKeys) {
  const select = $<HTMLSelectElement>(k);
  select.addEventListener('change', () => {
    (settings as unknown as Record<SelectKey, string>)[k] = select.value;
    if (k === 'kernel') settings.kernel = select.value as KernelId;
    onSettingsChanged(!viewOnly.has(k));
  });
}
customInput.addEventListener('input', () => {
  settings.customPalette = customInput.value;
  // Editing a preset turns it into a custom palette, starting from the preset's colours.
  if (settings.palette !== 'custom') {
    settings.palette = 'custom';
    paletteSelect.value = 'custom';
  }
  updateCustomPalettePreview();
  onSettingsChanged();
});
paletteSelect.addEventListener('change', () => {
  customInput.value = colorListText(settings);
  updateCustomPalettePreview();
});

// Load a palette file (.gpl, .hex, Paint.NET .txt) into the custom palette.
const paletteFile = $<HTMLInputElement>('palette-file');
$('load-palette').addEventListener('click', () => paletteFile.click());
paletteFile.addEventListener('change', async () => {
  const f = paletteFile.files?.[0];
  paletteFile.value = '';
  if (!f) return;
  const { colors } = parsePaletteText(await f.text());
  if (!colors.length) {
    const msg = $<HTMLElement>('custom-msg');
    msg.textContent = `No colours found in “${f.name}”.`;
    msg.classList.add('warn');
    return;
  }
  settings.palette = 'custom';
  settings.customPalette = formatHexPalette(colors);
  syncControls();
  onSettingsChanged();
});

$('reset-adjust').addEventListener('click', () => {
  settings.brightness = DEFAULT_SETTINGS.brightness;
  settings.contrast = DEFAULT_SETTINGS.contrast;
  settings.gamma = DEFAULT_SETTINGS.gamma;
  settings.saturation = DEFAULT_SETTINGS.saturation;
  syncControls();
  onSettingsChanged();
});

// ---------- Adaptive palette ----------

let adaptiveColors: [number, number, number][] = [];
const adaptiveCopy = $<HTMLButtonElement>('adaptive-copy');

function showAdaptiveColors(flat: Uint8Array | null): void {
  if (!flat) return;
  adaptiveColors = [];
  for (let i = 0; i < flat.length; i += 3) adaptiveColors.push([flat[i], flat[i + 1], flat[i + 2]]);
  $<HTMLElement>('adaptive-swatches').replaceChildren(
    ...adaptiveColors.map(([r, g, b]) => {
      const s = document.createElement('span');
      s.style.background = `rgb(${r} ${g} ${b})`;
      s.title = formatHexPalette([[r, g, b]]);
      return s;
    }),
  );
  adaptiveCopy.disabled = adaptiveColors.length === 0;
}

// Keep the colours picked for this image as an editable custom palette.
adaptiveCopy.addEventListener('click', () => {
  if (!adaptiveColors.length) return;
  settings.customPalette = formatHexPalette(adaptiveColors);
  settings.palette = 'custom';
  syncControls();
  onSettingsChanged();
});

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
  downloadBtn.disabled = false;
  downloadBtn.textContent = 'Download PNG';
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
        downloadBtn.disabled = false;
        layout();
        statusEl.textContent = `${source.width}×${source.height} → ${msg.width}×${msg.height} · ${msg.ms.toFixed(0)} ms`;
      }
      finishRender();
      break;
    }
    case 'exported': {
      if (msg.id !== exportId) break;
      resetDownloadButton();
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
    const availW = Math.max(1, stage.clientWidth - 32);
    const availH = Math.max(1, stage.clientHeight - 32);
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

$('open').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  const f = fileInput.files?.[0];
  if (f) void loadBlob(f, f.name);
  fileInput.value = '';
});
$('sample').addEventListener('click', () => loadImageData(makeSampleImage(), 'sample'));

window.addEventListener('paste', (e) => {
  if (e.target === customInput) return;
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
const batchFiles = $<HTMLInputElement>('batch-files');
const batchBtn = $<HTMLButtonElement>('batch');
const batchProgress = $<HTMLElement>('batch-progress');
const batchBar = $<HTMLProgressElement>('batch-bar');
const batchText = $<HTMLElement>('batch-text');
const batchResult = $<HTMLElement>('batch-result');

function endBatch(): void {
  batchWorker?.terminate();
  batchWorker = null;
  batchProgress.hidden = true;
  batchBtn.disabled = false;
}

function startBatch(files: File[]): void {
  if (!files.length || batchWorker) return;
  batchWorker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  batchBtn.disabled = true;
  batchProgress.hidden = false;
  batchBar.value = 0;
  batchResult.textContent = '';
  batchResult.classList.remove('warn');
  batchText.textContent = `Starting ${files.length} images…`;
  const names = files.map((f) => outputName(f.name));
  batchWorker.onmessage = (e: MessageEvent<FromWorker>) => {
    const msg = e.data;
    if (msg.type === 'batchProgress') {
      batchBar.value = msg.done / msg.total;
      batchText.textContent = msg.current ? `${msg.done + 1} of ${msg.total}: ${msg.current}` : 'Making the zip…';
    } else if (msg.type === 'batchDone') {
      endBatch();
      const url = URL.createObjectURL(msg.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `pixel-dither-${msg.count}-images.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      batchResult.textContent =
        `Done: ${msg.count} of ${files.length} images.` +
        (msg.failed.length ? ` Couldn't read: ${msg.failed.slice(0, 3).join(', ')}${msg.failed.length > 3 ? '…' : ''}` : '');
      batchResult.classList.toggle('warn', msg.failed.length > 0);
    } else if (msg.type === 'error') {
      endBatch();
      batchResult.textContent = `Batch failed: ${msg.message}`;
      batchResult.classList.add('warn');
    }
  };
  batchWorker.postMessage({ type: 'batch', id: 1, files, names, params: toParams(settings) } satisfies ToWorker);
}

batchBtn.addEventListener('click', () => batchFiles.click());
batchFiles.addEventListener('change', () => {
  const files = Array.from(batchFiles.files ?? []).filter((f) => f.type.startsWith('image/'));
  batchFiles.value = '';
  startBatch(files);
});
$('batch-cancel').addEventListener('click', () => {
  endBatch();
  batchResult.textContent = 'Batch cancelled.';
  batchResult.classList.remove('warn');
});

downloadBtn.addEventListener('click', () => {
  if (!source) return;
  exportId = ++seq;
  downloadBtn.disabled = true;
  downloadBtn.textContent = 'Preparing…';
  send({ type: 'export', id: exportId, params: toParams(settings) });
});

syncControls();
