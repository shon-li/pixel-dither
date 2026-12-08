// The control panel, built the way DialKit is meant to be used (https://www.dialkit.dev, MIT):
// one floating root, and one panel declared as a config object whose keys become labels.
// Our Settings stay the source of truth. When the method or palette changes which controls
// apply, the config is rebuilt from the settings and DialKit redraws the panel.
import { createDialKit, createDialRoot, type DialConfig, type DialValue } from 'dialkit/vanilla';
import 'dialkit/vanilla/styles.css';
import { KERNELS } from '../core/dither/kernels.ts';
import { formatHexPalette, parseHexPalette } from '../core/palette.ts';
import { PRESETS, PRESET_PREFIX } from '../core/presets.ts';
import type { Rgb8 } from '../core/quantize.ts';
import { MAX_LEVELS, colorListText, isColorList, type Settings } from './settings.ts';

export type PanelAction = 'open' | 'sample' | 'loadPaletteFile' | 'copyToCustom' | 'resetAdjustments' | 'download' | 'batch';

export interface PanelHandlers {
  /** These settings were changed from the panel (already written to `settings`). */
  changed(keys: (keyof Settings)[]): void;
  action(action: PanelAction): void;
  /** The panel was opened or collapsed. */
  openChange(open: boolean): void;
}

export interface Panel {
  /** Push settings changed from code into the panel. */
  sync(): void;
  /** Colours the adaptive palette picked from the image, shown as swatches. */
  setAdaptiveColors(colors: Rgb8[]): void;
  setBatchRunning(running: boolean): void;
  /** The floating panel, for measuring how much of the page it covers. */
  readonly element: HTMLElement;
}

/** Swatches shown as colour controls; longer palettes still work, they just aren't all listed. */
const MAX_SWATCHES = 64;

/** Panel paths that map one-to-one onto a setting. */
const BINDINGS: Record<string, keyof Settings> = {
  'image.pixelSize': 'pixelSize',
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
const SWATCH_PREFIX = 'palette.swatches.';
const swatchKey = (i: number) => `colour ${i + 1}`;

const ACTIONS: Record<string, PanelAction> = {
  'image.open': 'open',
  'image.sample': 'sample',
  'palette.loadPaletteFile': 'loadPaletteFile',
  'palette.copyToCustom': 'copyToCustom',
  'adjust.reset': 'resetAdjustments',
  'export.download': 'download',
  'export.batch': 'batch',
};

const hex = ([r, g, b]: Rgb8) => formatHexPalette([[r, g, b]]);
const select = (value: string, options: { value: string; label: string }[]) => ({ type: 'select' as const, options, default: value });
const action = (label: string) => ({ type: 'action' as const, label });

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

  /** The colours the swatches show for the current palette. */
  const swatchColors = (): Rgb8[] => {
    if (settings.palette === 'adaptive') return adaptive;
    if (isColorList(settings.palette)) return parseHexPalette(colorListText(settings)).colors as Rgb8[];
    return [];
  };

  function buildConfig(): DialConfig {
    const s = settings;
    const color = s.palette === 'rgb' || s.palette === 'adaptive' || isColorList(s.palette);
    const swatches = swatchColors().slice(0, MAX_SWATCHES);

    const dither: DialConfig = {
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
      colours: select(s.palette, [
        { value: 'bw', label: 'Black & white' },
        { value: 'gray', label: 'Grayscale levels' },
        { value: 'rgb', label: 'RGB levels' },
        { value: 'custom', label: 'Custom colours' },
        { value: 'adaptive', label: 'From the image' },
        ...PRESETS.map((p) => ({ value: PRESET_PREFIX + p.id, label: `${p.name} · ${parseHexPalette(p.colors).colors.length}` })),
      ]),
    };
    if (s.palette === 'gray' || s.palette === 'rgb') palette.levels = [s.levels, 2, MAX_LEVELS[s.palette], 1];
    if (s.palette === 'adaptive') palette.coloursToPick = [s.adaptiveColors, 2, 64, 1];
    if (isColorList(s.palette)) {
      palette.hexColours = { type: 'text', default: colorListText(s), placeholder: '#000000 #ffffff #ff004d …' };
    }
    if (swatches.length) {
      const folder: DialConfig = { _collapsed: true };
      swatches.forEach((c, i) => (folder[swatchKey(i)] = { type: 'color', default: hex(c) }));
      palette.swatches = folder;
    }
    if (isColorList(s.palette)) palette.loadPaletteFile = action('Load Palette File…');
    if (s.palette === 'adaptive' && adaptive.length) palette.copyToCustom = action('Copy to Custom Colours');

    const adjust: DialConfig = {
      brightness: [s.brightness, -100, 100, 1],
      contrast: [s.contrast, -100, 100, 1],
      gamma: [s.gamma, 0.25, 4, 0.05],
    };
    if (color) adjust.saturation = [s.saturation, 0, 200, 1];
    adjust.reset = action('Reset Adjustments');

    return {
      image: {
        open: action('Open Image…'),
        sample: action('Sample Picture'),
        pixelSize: [s.pixelSize, 1, 16, 1],
      },
      dither,
      palette,
      adjust,
      view: {
        zoom: select(s.zoom, [
          { value: 'fit', label: 'Fit' },
          { value: '1', label: '1×' },
          { value: '2', label: '2×' },
          { value: '4', label: '4×' },
        ]),
        compare: s.compare,
      },
      export: {
        download: action('Download PNG'),
        batch: action(batchRunning ? 'Cancel Batch' : 'Process Several Images…'),
      },
    };
  }

  /** What each panel path should currently show. */
  function wanted(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [path, key] of Object.entries(BINDINGS)) out[path] = settings[key];
    if (isColorList(settings.palette)) out[HEX_PATH] = colorListText(settings);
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

  // Typing in the hex box must not lose focus, so a rebuild that would redraw the
  // panel waits until the box is left. Value updates go through straight away.
  let configDirty = false;
  const typing = () => {
    const a = document.activeElement;
    return a instanceof HTMLTextAreaElement && root.element.contains(a);
  };

  function sync(): void {
    applying = true;
    try {
      if (typing()) configDirty = true;
      else {
        configDirty = false;
        kit.updateConfig(buildConfig());
      }
      // updateConfig keeps the panel's previous values, so set ours explicitly.
      const current = flatten(kit.getValues() as Record<string, unknown>);
      const updates: Record<string, unknown> = {};
      for (const [path, v] of Object.entries(wanted())) {
        if (path in current && current[path] !== v) updates[path] = v;
      }
      for (const [path, v] of Object.entries(updates)) kit.setValue(path, v as DialValue);
    } finally {
      applying = false;
    }
  }

  root.element.addEventListener('focusout', () => {
    // Let focus settle first: moving between controls inside the panel is not "leaving".
    setTimeout(() => {
      if (configDirty && !typing()) sync();
    });
  });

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

    if (!changed.length) return;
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
    get element() {
      return root.element;
    },
  };
}
