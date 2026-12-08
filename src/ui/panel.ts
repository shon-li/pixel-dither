// The control sidebar, built from DialKit's individual controls (https://www.dialkit.dev, MIT).
// We use DialKit's controls and folders in our own layout, so options can still
// appear and disappear with the chosen method and palette.
import {
  mountButtonGroup,
  mountFolder,
  mountSegmentedControl,
  mountSelectControl,
  mountSlider,
  mountToggle,
  type ButtonGroupProps,
} from 'dialkit/vanilla';
import 'dialkit/vanilla/styles.css';
import { KERNELS } from '../core/dither/kernels.ts';
import { parseHexPalette } from '../core/palette.ts';
import { PRESETS, PRESET_PREFIX } from '../core/presets.ts';
import { MAX_LEVELS, type Settings } from './settings.ts';

export interface PanelHandlers {
  /** A setting was changed from the panel. `viewOnly` settings don't need a new render. */
  changed(key: keyof Settings, viewOnly: boolean): void;
  open(): void;
  sample(): void;
  loadPaletteFile(): void;
  copyAdaptive(): void;
  resetAdjustments(): void;
  batch(): void;
  cancelBatch(): void;
  download(): void;
}

export interface Panel {
  /** Push the current settings into every control (after settings change from code). */
  sync(): void;
  setDownload(label: string, enabled: boolean): void;
  setAdaptiveCopyEnabled(enabled: boolean): void;
}

/** Visibility rules, read by updateVisibility() in main.ts. */
interface SlotRules {
  method?: string;
  palette?: string;
  needs?: 'color' | 'rgb';
}

const VIEW_ONLY = new Set<keyof Settings>(['zoom', 'compare']);

type NumKey = { [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings];
type BoolKey = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];
type StrKey = { [K in keyof Settings]: Settings[K] extends string ? K : never }[keyof Settings];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Node[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...children);
  return e;
}

export function buildPanel(host: HTMLElement, settings: Settings, h: PanelHandlers): Panel {
  // DialKit's styles hang off a root element; "system" follows the OS light/dark setting.
  const root = el('div', { className: 'dialkit-root dk-sidebar' });
  root.dataset.theme = 'system';
  root.dataset.mode = 'inline';
  const panel = el('div', { className: 'dialkit-panel' });
  panel.dataset.mode = 'inline';
  const inner = el('div', { className: 'dialkit-panel-inner' });
  panel.append(inner);
  root.append(panel);
  host.append(root);

  const syncers: (() => void)[] = [];
  const top = mountFolder(inner, { title: 'Pixel Dither', isRoot: true, defaultOpen: true, inline: true });
  const section = (title: string) => mountFolder(top.body, { title, defaultOpen: true }).body;

  /** A wrapper element for one control, carrying its visibility rules. */
  const slot = (parent: HTMLElement, rules: SlotRules = {}, id?: string) => {
    const s = el('div', { className: 'dk-slot' });
    if (id) s.id = id;
    if (rules.method) s.dataset.method = rules.method;
    if (rules.palette) s.dataset.palette = rules.palette;
    if (rules.needs) s.dataset.needs = rules.needs;
    parent.append(s);
    return s;
  };

  // DialKit controls are controlled: after a change they show the new value only once
  // update() is called, which each helper below does right after `set`.
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    settings[key] = value;
    h.changed(key, VIEW_ONLY.has(key));
  };

  const slider = (
    parent: HTMLElement,
    key: NumKey,
    label: string,
    range: { min: number; max: number | (() => number); step: number; unit?: string },
    rules?: SlotRules,
  ) => {
    const max = () => (typeof range.max === 'function' ? range.max() : range.max);
    const props = () => ({
      label,
      value: settings[key],
      min: range.min,
      max: max(),
      step: range.step,
      unit: range.unit,
      onChange: (v: number) => {
        set(key, v);
        m.update(props());
      },
    });
    const m = mountSlider(slot(parent, rules), props());
    syncers.push(() => m.update(props()));
  };

  const toggle = (parent: HTMLElement, key: BoolKey, label: string, rules?: SlotRules) => {
    const props = () => ({
      label,
      checked: settings[key],
      onChange: (v: boolean) => {
        set(key, v);
        m.update(props());
      },
    });
    const m = mountToggle(slot(parent, rules), props());
    syncers.push(() => m.update(props()));
  };

  const select = (parent: HTMLElement, key: StrKey, label: string, options: { value: string; label: string }[], rules?: SlotRules) => {
    const props = () => ({
      label,
      value: settings[key] as string,
      options,
      onChange: (v: string) => {
        set(key, v as Settings[typeof key]);
        m.update(props());
      },
    });
    const m = mountSelectControl(slot(parent, rules), props());
    syncers.push(() => m.update(props()));
  };

  const segmented = (parent: HTMLElement, key: StrKey, label: string, options: { value: string; label: string }[], rules?: SlotRules) => {
    const s = slot(parent, rules);
    s.classList.add('dk-labelled');
    s.append(el('span', { className: 'dk-row-label', textContent: label }));
    const props = () => ({
      options,
      value: settings[key] as string,
      onChange: (v: string) => {
        set(key, v as Settings[typeof key]);
        m.update(props());
      },
    });
    const m = mountSegmentedControl(s, props());
    syncers.push(() => m.update(props()));
  };

  const buttons = (parent: HTMLElement, list: ButtonGroupProps['buttons'], rules?: SlotRules, id?: string) => {
    const s = slot(parent, rules, id);
    return { slot: s, mounted: mountButtonGroup(s, { buttons: list }) };
  };

  /** Plain element (hint, swatches, …) that sits between DialKit controls. */
  const extra = (parent: HTMLElement, node: HTMLElement, rules?: SlotRules) => {
    slot(parent, rules).append(node);
    return node;
  };

  // ---- Image ----
  const image = section('Image');
  buttons(image, [
    { label: 'Open image…', onClick: h.open },
    { label: 'Sample picture', onClick: h.sample },
  ]);
  slider(image, 'pixelSize', 'Pixel size', { min: 1, max: 16, step: 1, unit: 'px' });

  // ---- Dither ----
  const dither = section('Dither');
  select(dither, 'method', 'Method', [
    { value: 'error-diffusion', label: 'Error diffusion' },
    { value: 'blue-noise', label: 'Blue noise' },
    { value: 'bayer', label: 'Bayer' },
  ]);
  select(
    dither,
    'kernel',
    'Kernel',
    Object.entries(KERNELS).map(([value, k]) => ({ value, label: k.name })),
    { method: 'error-diffusion' },
  );
  segmented(
    dither,
    'bayerSize',
    'Matrix',
    ['2', '4', '8', '16'].map((v) => ({ value: v, label: `${v}×${v}` })),
    { method: 'bayer' },
  );
  slider(dither, 'strength', 'Strength', { min: 0, max: 100, step: 1, unit: '%' });
  toggle(dither, 'serpentine', 'Serpentine scan', { method: 'error-diffusion' });
  toggle(dither, 'clampError', 'Clamp error', { method: 'error-diffusion' });
  toggle(dither, 'perChannel', 'Noise per channel', { method: 'blue-noise', needs: 'rgb' });
  toggle(dither, 'linearLight', 'Linear light');

  // ---- Palette ----
  const pal = section('Palette');
  select(pal, 'palette', 'Colours', [
    { value: 'bw', label: 'Black & white' },
    { value: 'gray', label: 'Grayscale levels' },
    { value: 'rgb', label: 'RGB levels' },
    { value: 'custom', label: 'Custom colours' },
    { value: 'adaptive', label: 'From the image' },
    ...PRESETS.map((p) => ({ value: PRESET_PREFIX + p.id, label: `${p.name} · ${parseHexPalette(p.colors).colors.length}` })),
  ]);
  slider(
    pal,
    'levels',
    'Levels',
    { min: 2, max: () => (settings.palette === 'gray' || settings.palette === 'rgb' ? MAX_LEVELS[settings.palette] : 16), step: 1 },
    { palette: 'gray rgb' },
  );

  // Adaptive palette.
  slider(pal, 'adaptiveColors', 'Colours to pick', { min: 2, max: 64, step: 1 }, { palette: 'adaptive' });
  extra(pal, el('div', { id: 'adaptive-swatches', className: 'swatches' }), { palette: 'adaptive' });
  extra(pal, el('p', { className: 'hint', textContent: 'Picked from the adjusted image each time it changes.' }), { palette: 'adaptive' });
  const adaptiveCopy = buttons(pal, [{ label: 'Copy to custom colours', onClick: h.copyAdaptive }], { palette: 'adaptive' });

  // Custom colours and presets.
  const editor = el('div', { className: 'dk-field' });
  editor.append(
    el(
      'label',
      { className: 'dk-field-head', htmlFor: 'customPalette' },
      el('span', { textContent: 'Hex colours' }),
      el('span', { id: 'custom-count' }),
    ),
    el('textarea', { id: 'customPalette', rows: 4, spellcheck: false, placeholder: '#000000 #ffffff #ff004d …' }),
    el('div', { id: 'swatches', className: 'swatches' }),
    el('p', { id: 'preset-credit', className: 'hint' }),
    el('p', { id: 'custom-msg', className: 'hint' }),
  );
  extra(pal, editor, { palette: 'custom preset' });
  buttons(pal, [{ label: 'Load palette file…', onClick: h.loadPaletteFile }], { palette: 'custom preset' });

  // ---- Adjust ----
  const adjust = section('Adjust');
  slider(adjust, 'brightness', 'Brightness', { min: -100, max: 100, step: 1 });
  slider(adjust, 'contrast', 'Contrast', { min: -100, max: 100, step: 1 });
  slider(adjust, 'gamma', 'Gamma', { min: 0.25, max: 4, step: 0.05 });
  slider(adjust, 'saturation', 'Saturation', { min: 0, max: 200, step: 1, unit: '%' }, { needs: 'color' });
  buttons(adjust, [{ label: 'Reset adjustments', onClick: h.resetAdjustments }]);

  // ---- View & export ----
  const view = section('View & export');
  segmented(view, 'zoom', 'Zoom', [
    { value: 'fit', label: 'Fit' },
    { value: '1', label: '1×' },
    { value: '2', label: '2×' },
    { value: '4', label: '4×' },
  ]);
  toggle(view, 'compare', 'Compare with original');
  const download = buttons(view, [{ label: 'Download PNG', onClick: h.download }], {}, 'download-slot');
  download.slot.classList.add('dk-primary', 'is-disabled');

  // ---- Batch ----
  const batch = section('Batch');
  extra(batch, el('p', { className: 'hint', textContent: 'Dither several images with these settings and download them as one zip.' }));
  buttons(batch, [{ label: 'Process several images…', onClick: h.batch }], {}, 'batch-slot');
  const progress = el('div', { id: 'batch-progress', className: 'batch', hidden: true });
  progress.append(
    el('progress', { id: 'batch-bar', max: 1, value: 0 }),
    el('div', { className: 'batch-row' }, el('span', { id: 'batch-text', className: 'hint' })),
  );
  extra(batch, progress);
  const cancel = buttons(batch, [{ label: 'Cancel batch', onClick: h.cancelBatch }], {}, 'batch-cancel-slot');
  cancel.slot.hidden = true;
  extra(batch, el('p', { id: 'batch-result', className: 'hint' }));

  // Status line under the panel.
  host.append(el('p', { id: 'status', className: 'status', textContent: 'No image loaded.' }));

  return {
    sync: () => syncers.forEach((s) => s()),
    setDownload(label, enabled) {
      download.mounted.update({ buttons: [{ label, onClick: h.download }] });
      download.slot.classList.toggle('is-disabled', !enabled);
    },
    setAdaptiveCopyEnabled(enabled) {
      adaptiveCopy.slot.classList.toggle('is-disabled', !enabled);
    },
  };
}
