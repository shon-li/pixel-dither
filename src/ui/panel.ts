// The control panel, built the way DialKit is meant to be used (https://www.dialkit.dev, MIT):
// one floating root, and one panel declared as a config object whose keys become labels.
// Our Settings stay the source of truth. When the method or palette changes which controls
// apply, the config is rebuilt from the settings and DialKit redraws the panel.
import { createDialKit, createDialRoot, mountSegmentedControl, type DialConfig, type DialValue } from 'dialkit/vanilla';
import 'dialkit/vanilla/styles.css';
import { KERNELS } from '../core/dither/kernels.ts';
import { formatHexPalette, parseHexPalette } from '../core/palette.ts';
import { PRESETS, PRESET_PREFIX } from '../core/presets.ts';
import type { Rgb8 } from '../core/quantize.ts';
import {
  MAX_LEVELS,
  OUTPUT_MAX,
  OUTPUT_MIN,
  SCREEN_PRESETS,
  colorListText,
  exactBlockSizes,
  isColorList,
  resolveOutput,
  thisScreen,
  type Settings,
} from './settings.ts';

export type PanelAction =
  | 'open'
  | 'sample'
  | 'resetFraming'
  | 'loadPaletteFile'
  | 'copyToCustom'
  | 'resetAdjustments'
  | 'download'
  | 'batch';

export interface PanelHandlers {
  /** These settings were changed from the panel (already written to `settings`). */
  changed(keys: (keyof Settings)[]): void;
  action(action: PanelAction): void;
  /** The panel was opened or collapsed. */
  openChange(open: boolean): void;
  /** A problem with something typed into the panel, or null once it is fixed. */
  notice(text: string | null): void;
}

export interface Panel {
  /** Push settings changed from code into the panel. */
  sync(): void;
  /** Colours the adaptive palette picked from the image, shown as swatches. */
  setAdaptiveColors(colors: Rgb8[]): void;
  setBatchRunning(running: boolean): void;
  /** The loaded picture's size, shown as the output size when it keeps its own size. */
  setSourceSize(size: { width: number; height: number } | null): void;
  /** The floating panel, for measuring how much of the page it covers. */
  readonly element: HTMLElement;
}

/** Swatches shown as colour controls; longer palettes still work, they just aren't all listed. */
const MAX_SWATCHES = 64;

/** Panel paths that map one-to-one onto a setting. */
const BINDINGS: Record<string, keyof Settings> = {
  pixelSize: 'pixelSize',
  'output.size': 'outputSize',
  'output.framing': 'outputFit',
  'output.scale': 'outputScale',
  'output.bars': 'outputBars',
  'dither.method': 'method',
  'dither.kernel': 'kernel',
  'dither.matrix': 'bayerSize',
  'dither.strength': 'strength',
  'dither.serpentineScan': 'serpentine',
  'dither.clampError': 'clampError',
  'dither.noisePerChannel': 'perChannel',
  'dither.linearLight': 'linearLight',
  'palette.colours': 'palette',
  'palette.levels': 'levels',
  'palette.coloursToPick': 'adaptiveColors',
  'adjust.brightness': 'brightness',
  'adjust.contrast': 'contrast',
  'adjust.gamma': 'gamma',
  'adjust.saturation': 'saturation',
  'view.zoom': 'zoom',
  'view.compare': 'compare',
};
const HEX_PATH = 'palette.hexColours';
/** Block sizes that divide a fixed output size exactly; picking one sets the pixel size. */
const EXACT_PATH = 'exactFit';
const NOT_EXACT = 'none';
const WIDTH_PATH = 'output.width';
const HEIGHT_PATH = 'output.height';
/** Text boxes: never overwritten while the user is typing in the panel. */
const TEXT_PATHS = new Set([HEX_PATH, WIDTH_PATH, HEIGHT_PATH]);
const SWATCH_PREFIX = 'palette.swatches.';
const swatchKey = (i: number) => `colour ${i + 1}`;

const ACTIONS: Record<string, PanelAction> = {
  open: 'open',
  sample: 'sample',
  'output.recentre': 'resetFraming',
  'palette.loadPaletteFile': 'loadPaletteFile',
  'palette.copyToCustom': 'copyToCustom',
  'adjust.reset': 'resetAdjustments',
  'export.download': 'download',
  'export.batch': 'batch',
};

/**
 * Choices shown as a row of buttons (DialKit's segmented control, as its toggles use)
 * instead of a menu. They stay select controls in the config, so values flow as usual;
 * the menu row is hidden and the buttons drive it. Keyed by the control's label.
 */
const SEGMENTED: Record<string, string> = { Zoom: 'view.zoom', Framing: 'output.framing' };

const hex = ([r, g, b]: Rgb8) => formatHexPalette([[r, g, b]]);
const select = (value: string, options: { value: string; label: string }[]) => ({ type: 'select' as const, options, default: value });
const action = (label: string) => ({ type: 'action' as const, label });

/**
 * The shape of a config, without current values: two configs with the same structure
 * draw the same controls, so DialKit need not rebuild the panel.
 */
function structure(config: DialConfig): string {
  return JSON.stringify(config, (key, v) => {
    if (key === 'default' || key === '_collapsed') return undefined;
    if (Array.isArray(v) && typeof v[0] === 'number') return v.slice(1); // slider: drop the value
    if (typeof v === 'boolean') return 'toggle';
    return v;
  });
}

/** Flatten DialKit's nested values into path → value. */
function flatten(values: Record<string, unknown>, prefix = '', out: Record<string, unknown> = {}): Record<string, unknown> {
  for (const [k, v] of Object.entries(values)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v as Record<string, unknown>, path, out);
    else out[path] = v;
  }
  return out;
}

export function createPanel(settings: Settings, h: PanelHandlers): Panel {
  let adaptive: Rgb8[] = [];
  let batchRunning = false;
  let sourceSize: { width: number; height: number } | null = null;
  /** Folders the user opened or closed, by title, so a rebuild keeps them that way. */
  const folderOpen = new Map<string, boolean>();
  const collapsed = (title: string, byDefault: boolean) => !(folderOpen.get(title) ?? !byDefault);

  /** The output size to show: the fixed size, else the picture's size (if one is loaded). */
  const shownSize = () => resolveOutput(settings) ?? sourceSize;

  /** For a fixed output size: the exact-fit block sizes, and which one is in use (or NOT_EXACT). */
  const exactFit = () => {
    const out = resolveOutput(settings);
    if (!out) return null;
    const sizes = exactBlockSizes(out.width, out.height, 16);
    return { out, sizes, value: sizes.includes(settings.pixelSize) ? String(settings.pixelSize) : NOT_EXACT };
  };

  /** The colours the swatches show for the current palette. */
  const swatchColors = (): Rgb8[] => {
    if (settings.palette === 'adaptive') return adaptive;
    if (isColorList(settings.palette)) return parseHexPalette(colorListText(settings)).colors as Rgb8[];
    return [];
  };

  function buildConfig(): DialConfig {
    const s = settings;
    const screen = thisScreen();
    const color = s.palette === 'rgb' || s.palette === 'adaptive' || isColorList(s.palette);
    const swatches = swatchColors().slice(0, MAX_SWATCHES);

    const dither: DialConfig = {
      _collapsed: collapsed('Dither', false),
      method: select(s.method, [
        { value: 'error-diffusion', label: 'Error diffusion' },
        { value: 'blue-noise', label: 'Blue noise' },
        { value: 'bayer', label: 'Bayer' },
      ]),
    };
    if (s.method === 'error-diffusion') {
      dither.kernel = select(s.kernel, Object.entries(KERNELS).map(([value, k]) => ({ value, label: k.name })));
    }
    if (s.method === 'bayer') {
      dither.matrix = select(s.bayerSize, ['2', '4', '8', '16'].map((v) => ({ value: v, label: `${v}×${v}` })));
    }
    dither.strength = [s.strength, 0, 100, 1];
    if (s.method === 'error-diffusion') {
      dither.serpentineScan = s.serpentine;
      dither.clampError = s.clampError;
    }
    if (s.method === 'blue-noise' && s.palette === 'rgb') dither.noisePerChannel = s.perChannel;
    dither.linearLight = s.linearLight;

    const palette: DialConfig = {
      _collapsed: collapsed('Palette', false),
      colours: select(s.palette, [
        { value: 'rgb', label: 'RGB levels' },
        { value: 'adaptive', label: 'From the image' },
        { value: 'bw', label: 'Black & white' },
        { value: 'gray', label: 'Grayscale levels' },
        { value: 'custom', label: 'Custom colours' },
        ...PRESETS.map((p) => ({ value: PRESET_PREFIX + p.id, label: `${p.name} · ${parseHexPalette(p.colors).colors.length}` })),
      ]),
    };
    if (s.palette === 'gray' || s.palette === 'rgb') palette.levels = [s.levels, 2, MAX_LEVELS[s.palette], 1];
    if (s.palette === 'adaptive') palette.coloursToPick = [s.adaptiveColors, 2, 64, 1];
    if (isColorList(s.palette)) {
      palette.hexColours = { type: 'text', default: colorListText(s), placeholder: '#000000 #ffffff #ff004d …' };
    }
    if (swatches.length) {
      const folder: DialConfig = { _collapsed: collapsed('Swatches', true) };
      swatches.forEach((c, i) => (folder[swatchKey(i)] = { type: 'color', default: hex(c) }));
      palette.swatches = folder;
    }
    if (isColorList(s.palette)) palette.loadPaletteFile = action('Load Palette File…');
    if (s.palette === 'adaptive' && adaptive.length) palette.copyToCustom = action('Copy to Custom Colours');

    const adjust: DialConfig = {
      _collapsed: collapsed('Adjust', true),
      brightness: [s.brightness, -100, 100, 1],
      contrast: [s.contrast, -100, 100, 1],
      gamma: [s.gamma, 0.25, 4, 0.05],
    };
    if (color) adjust.saturation = [s.saturation, 0, 200, 1];
    adjust.reset = action('Reset Adjustments');

    // Width and height are always shown and editable: typing a size switches to Custom Size.
    const output: DialConfig = {
      _collapsed: collapsed('Output', false),
      size: select(s.outputSize, [
        { value: 'image', label: 'Same as Picture' },
        { value: 'custom', label: 'Custom Size' },
        { value: 'screen', label: `This Screen · ${screen.width}×${screen.height}` },
        ...SCREEN_PRESETS.map((p) => ({ value: p.id, label: `${p.label} · ${p.width}×${p.height}` })),
      ]),
      width: { type: 'text', default: String(shownSize()?.width ?? ''), placeholder: 'Width in pixels' },
      height: { type: 'text', default: String(shownSize()?.height ?? ''), placeholder: 'Height in pixels' },
    };
    if (resolveOutput(s)) {
      output.framing = select(s.outputFit, [
        { value: 'fill', label: 'Fill' },
        { value: 'fit', label: 'Fit' },
      ]);
      output.scale = [s.outputScale, 1, 4, 0.05];
      if (s.outputFit === 'fit') {
        output.bars = select(s.outputBars, [
          { value: 'dark', label: 'Darkest Colour' },
          { value: 'light', label: 'Lightest Colour' },
        ]);
      }
      if (s.outputScale !== 1 || s.outputAlignX !== 0.5 || s.outputAlignY !== 0.5) output.recentre = action('Re-centre Picture');
    }

    // The picture controls sit directly under the panel's title.
    const top: DialConfig = {
      open: action('Open Image…'),
      sample: action('Sample Picture'),
      pixelSize: [s.pixelSize, 1, 16, 1],
    };
    const exact = exactFit();
    if (exact) {
      // The options depend only on the output size, so moving the slider never redraws the panel.
      top.exactFit = select(exact.value, [
        { value: NOT_EXACT, label: 'None (edges trimmed)' },
        // e.g. "8 px (480×270)": the block size, and the grid of blocks it makes.
        ...exact.sizes.map((n) => ({ value: String(n), label: `${n} px (${exact.out.width / n}×${exact.out.height / n})` })),
      ]);
    }

    return {
      ...top,
      output,
      dither,
      palette,
      adjust,
      view: {
        _collapsed: collapsed('View', false),
        zoom: select(s.zoom, [
          { value: 'fit', label: 'Fit' },
          { value: '1', label: '1×' },
          { value: '2', label: '2×' },
        ]),
        compare: s.compare,
      },
      export: {
        _collapsed: collapsed('Export', false),
        download: action('Download PNG'),
        batch: action(batchRunning ? 'Cancel Batch' : 'Use This Effect on Several Images…'),
      },
    };
  }

  /** What each panel path should currently show. */
  function wanted(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [path, key] of Object.entries(BINDINGS)) out[path] = settings[key];
    if (isColorList(settings.palette)) out[HEX_PATH] = colorListText(settings);
    const exact = exactFit();
    if (exact) out[EXACT_PATH] = exact.value;
    out[WIDTH_PATH] = String(shownSize()?.width ?? '');
    out[HEIGHT_PATH] = String(shownSize()?.height ?? '');
    swatchColors()
      .slice(0, MAX_SWATCHES)
      .forEach((c, i) => (out[SWATCH_PREFIX + swatchKey(i)] = hex(c)));
    return out;
  }

  const root = createDialRoot({
    position: 'top-right',
    theme: 'system',
    versions: 'menu',
    // On a phone the panel would cover the picture, so it starts collapsed there.
    defaultOpen: window.innerWidth > 720,
    onOpenChange: (open) => h.openChange(open),
  });

  let applying = false;
  const kit = createDialKit('Pixel Dither', buildConfig(), {
    id: 'pixel-dither',
    onAction: (path) => {
      const a = ACTIONS[path];
      if (a) h.action(a);
    },
  });

  // A rebuild redraws the whole panel, so it waits while a text box is being typed in,
  // and while a slider is being dragged (a drag would end when its slider is redrawn).
  let builtStructure = '';
  const scroller = () => root.element.querySelector<HTMLElement>('.dialkit-panel-inner');
  const typing = () => {
    const a = document.activeElement;
    return a instanceof HTMLTextAreaElement && root.element.contains(a);
  };
  let pressed = false;
  root.element.addEventListener('pointerdown', () => (pressed = true), true);
  const release = () => {
    if (!pressed) return;
    pressed = false;
    setTimeout(() => sync()); // after any click this press makes
  };
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', release, true);

  function sync(): void {
    applying = true;
    try {
      const config = buildConfig();
      const shape = structure(config);
      if (shape !== builtStructure) {
        if (!typing() && !pressed) {
          builtStructure = shape;
          // The rebuild swaps in a new scrolling box, which would start at the top.
          const top = scroller()?.scrollTop ?? 0;
          kit.updateConfig(config);
          if (top) {
            const restore = () => {
              const el = scroller();
              if (el && el.scrollTop !== top) el.scrollTop = top;
            };
            restore();
            requestAnimationFrame(restore); // in case it's drawn a frame later
          }
        }
      }
      // updateConfig keeps the panel's previous values, so set ours explicitly.
      const current = flatten(kit.getValues() as Record<string, unknown>);
      const updates: Record<string, unknown> = {};
      const busy = typing();
      for (const [path, v] of Object.entries(wanted())) {
        if (busy && TEXT_PATHS.has(path)) continue;
        if (path in current && current[path] !== v) updates[path] = v;
      }
      for (const [path, v] of Object.entries(updates)) kit.setValue(path, v as DialValue);
      updateSegments();
    } finally {
      applying = false;
    }
  }

  root.element.addEventListener('focusout', () => {
    // Let focus settle first: moving between controls inside the panel is not "leaving".
    // Leaving a text box also puts back what it should show if the text was not usable.
    setTimeout(() => {
      if (typing()) return;
      h.notice(null); // the size boxes show a usable size again
      sync();
    });
  });

  // Show SEGMENTED selects as button rows. DialKit redraws controls when the config's shape
  // changes, so the rows are added again whenever their select row is new.
  const segments = new Map<string, { select: Element; row: HTMLElement; control: ReturnType<typeof mountSegmentedControl> }>();
  const segmentProps = (path: string) => {
    const values = flatten(kit.getValues() as Record<string, unknown>);
    const opts = (buildConfig() as Record<string, Record<string, { options?: { value: string; label: string }[] }>>)[path.split('.')[0]]?.[
      path.split('.')[1]
    ]?.options;
    return { options: opts ?? [], value: String(values[path] ?? ''), onChange: (v: string) => kit.setValue(path, v) };
  };
  function attachSegments(): void {
    for (const [label, path] of Object.entries(SEGMENTED)) {
      const select = [...root.element.querySelectorAll('.dialkit-select-label')].find((l) => l.textContent === label)?.closest('.dialkit-select-row');
      const seg = segments.get(path);
      if (seg && (seg.select === select || !select)) {
        if (!select) {
          seg.control.destroy();
          seg.row.remove();
          segments.delete(path);
        }
        continue;
      }
      seg?.control.destroy();
      seg?.row.remove();
      if (!select) continue;
      select.classList.add('pd-replaced');
      const row = document.createElement('div');
      row.className = 'dialkit-labeled-control';
      const name = document.createElement('span');
      name.className = 'dialkit-labeled-control-label';
      name.textContent = label;
      row.append(name);
      select.after(row);
      segments.set(path, { select, row, control: mountSegmentedControl(row, segmentProps(path)) });
    }
  }
  const updateSegments = () => segments.forEach((seg, path) => seg.control.update(segmentProps(path)));
  new MutationObserver(attachSegments).observe(root.element, { subtree: true, childList: true });

  // Remember folders the user opens or closes.
  new MutationObserver((records) => {
    for (const r of records) {
      const folder = r.target as HTMLElement;
      const title = folder.querySelector(':scope > .dialkit-folder-header .dialkit-folder-title')?.textContent?.trim();
      if (title && folder.dataset.open) folderOpen.set(title, folder.dataset.open === 'true');
    }
  }).observe(root.element, { subtree: true, attributes: true, attributeFilter: ['data-open'] });

  kit.subscribe((values) => {
    if (applying) return;
    const now = flatten(values as Record<string, unknown>);
    const changed: (keyof Settings)[] = [];
    const set = <K extends keyof Settings>(key: K, v: Settings[K]) => {
      if (settings[key] !== v) {
        settings[key] = v;
        changed.push(key);
      }
    };

    for (const [path, key] of Object.entries(BINDINGS)) {
      if (path in now && now[path] !== settings[key]) set(key, now[path] as never);
    }

    // Picking an exact fit sets the pixel size (unless the slider itself just moved).
    const picked = now[EXACT_PATH];
    let exactStale = false;
    if (typeof picked === 'string' && !changed.includes('pixelSize') && picked !== exactFit()?.value) {
      if (picked === NOT_EXACT) exactStale = true; // nothing to set: show the real state again
      else set('pixelSize', Number(picked));
    }

    if (changed.includes('outputSize')) h.notice(null);

    // Typing a width or height switches to a custom size, keeping the other side.
    // (When the size menu changed instead, the boxes still show the old size: leave them.)
    for (const [path, side] of changed.includes('outputSize') ? [] : ([[WIDTH_PATH, 'width'], [HEIGHT_PATH, 'height']] as const)) {
      const text = now[path];
      const shown = shownSize();
      if (typeof text !== 'string' || text === String(shown?.[side] ?? '')) continue;
      const v = /^\s*\d+\s*$/.test(text) ? Number(text) : NaN;
      if (!(v >= OUTPUT_MIN && v <= OUTPUT_MAX)) {
        h.notice(`${side === 'width' ? 'Width' : 'Height'} must be a whole number of pixels from ${OUTPUT_MIN} to ${OUTPUT_MAX}.`);
        continue;
      }
      h.notice(null);
      const other = side === 'width' ? 'height' : 'width';
      set(side === 'width' ? 'outputWidth' : 'outputHeight', v);
      set(other === 'width' ? 'outputWidth' : 'outputHeight', shown?.[other] ?? settings[other === 'width' ? 'outputWidth' : 'outputHeight']);
      set('outputSize', 'custom');
    }

    // Editing the colours of a preset or of the adaptive palette starts a custom palette from them.
    if (!changed.includes('palette')) {
      const hexNow = now[HEX_PATH];
      if (typeof hexNow === 'string' && isColorList(settings.palette) && hexNow !== colorListText(settings)) {
        set('customPalette', hexNow);
        set('palette', 'custom');
      } else {
        const colors = swatchColors();
        let edited = false;
        const next = colors.map((c, i) => {
          const v = now[SWATCH_PREFIX + swatchKey(i)];
          if (typeof v !== 'string' || v.toLowerCase() === hex(c)) return hex(c);
          edited = true;
          return v.slice(0, 7).toLowerCase();
        });
        if (edited) {
          set('customPalette', next.join(' '));
          set('palette', 'custom');
        }
      }
    }

    if (!changed.length) {
      if (exactStale) sync();
      return;
    }
    h.changed(changed);
    sync();
  }, false);

  return {
    sync,
    setAdaptiveColors(colors) {
      const same = colors.length === adaptive.length && colors.every((c, i) => hex(c) === hex(adaptive[i]));
      adaptive = colors;
      if (!same && settings.palette === 'adaptive') sync();
    },
    setBatchRunning(running) {
      batchRunning = running;
      sync();
    },
    setSourceSize(size) {
      sourceSize = size;
      sync();
    },
    get element() {
      return root.element;
    },
  };
}
