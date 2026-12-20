import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ICON_COLOR,
  EXCALIDRAW_DARK_THEME_FILTER,
  ICON_COLOR_PRESETS,
  iconPreviewFilter,
} from '../web/src/lib/excalidraw-icon-color';

type Rgb = [number, number, number];

function hexToRgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** What `invert(93%) hue-rotate(180deg)` does to one colour (Filter Effects spec matrices). */
function applyDarkThemeFilter([r, g, b]: Rgb): Rgb {
  const p = 0.93;
  const [ir, ig, ib] = [r, g, b].map((c) => c * (1 - p) + (1 - c) * p);
  return [
    clamp(-0.574 * ir + 1.43 * ig + 0.144 * ib),
    clamp(0.426 * ir + 0.43 * ig + 0.144 * ib),
    clamp(0.426 * ir + 1.43 * ig - 0.856 * ib),
  ];
}

/** WCAG relative luminance and contrast ratio. */
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = ([r, g, b]: Rgb) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// The board background is stored white and shown through the same filter in dark mode.
const WHITE = hexToRgb('#ffffff');
const DARK_CANVAS_BG = applyDarkThemeFilter(WHITE);

describe('Lucide icon colours in Excalidraw', () => {
  it('matches the filter Excalidraw puts on the dark-mode canvas', () => {
    const constants = readFileSync(
      path.resolve(
        import.meta.dirname,
        '../web/node_modules/@excalidraw/excalidraw/dist/types/excalidraw/constants.d.ts'
      ),
      'utf8'
    );
    expect(constants).toContain(`THEME_FILTER = "${EXCALIDRAW_DARK_THEME_FILTER}"`);
  });

  it('stores light-theme colours that stay readable in both themes', () => {
    expect(DEFAULT_ICON_COLOR).toBe('#1e1e1e');
    for (const c of ICON_COLOR_PRESETS) {
      expect(c).toMatch(/^#[0-9a-f]{6}$/);
      expect(contrast(hexToRgb(c), WHITE)).toBeGreaterThan(2);
      expect(contrast(applyDarkThemeFilter(hexToRgb(c)), DARK_CANVAS_BG)).toBeGreaterThan(2);
    }
  });

  it('makes the default text colour show light on the dark canvas and dark on the light one', () => {
    const stored = hexToRgb(DEFAULT_ICON_COLOR);
    expect(contrast(stored, WHITE)).toBeGreaterThan(7);
    expect(contrast(applyDarkThemeFilter(stored), DARK_CANVAS_BG)).toBeGreaterThan(7);
    expect(luminance(applyDarkThemeFilter(stored))).toBeGreaterThan(luminance(DARK_CANVAS_BG));
  });

  it('explains the old bug: a "dark" colour stored in dark mode ends up dark on the dark canvas', () => {
    const shown = applyDarkThemeFilter(hexToRgb('#f8f9fa'));
    expect(contrast(shown, DARK_CANVAS_BG)).toBeLessThan(1.5);
  });

  it('previews swatches through the canvas filter only in dark mode', () => {
    expect(iconPreviewFilter('light')).toBeUndefined();
    expect(iconPreviewFilter('dark')).toBe(EXCALIDRAW_DARK_THEME_FILTER);
  });
});
