/**
 * Colours for Lucide icons inserted into Excalidraw.
 *
 * Excalidraw 0.18 draws dark mode by putting `filter: invert(93%) hue-rotate(180deg)` on the
 * whole canvas (`.excalidraw.theme--dark canvas`). Shapes and text therefore store their
 * light-theme colour and get flipped on screen. Raster images are counter-inverted so photos
 * keep their colours, but SVG images are not (see `shouldResetImageFilter` in Excalidraw), so
 * an inserted icon is flipped exactly like a stroke is.
 *
 * That means the colour baked into the icon's SVG must always be the light-theme value, even
 * while the editor is in dark mode. Storing a "dark" colour such as #f8f9fa makes the icon render
 * near-black on the dark canvas and white on the light one, i.e. it no longer follows the theme.
 */

/** Same value as Excalidraw's internal THEME_FILTER (not exported from the package). */
export const EXCALIDRAW_DARK_THEME_FILTER = 'invert(93%) hue-rotate(180deg)';

/** Stored icon colours, always light-theme values (Excalidraw's default stroke palette). */
export const ICON_COLOR_PRESETS = [
  '#1e1e1e',
  '#495057',
  '#1971c2',
  '#2f9e44',
  '#e03131',
  '#f08c00',
  '#9c36b5',
] as const;

/** The text colour: shown as near-white in dark mode, like Excalidraw's own default stroke. */
export const DEFAULT_ICON_COLOR: string = ICON_COLOR_PRESETS[0];

/**
 * CSS filter for showing a stored colour the way the canvas will show it, so the picker's
 * swatches and previews match what lands on the board.
 */
export function iconPreviewFilter(theme: 'light' | 'dark'): string | undefined {
  return theme === 'dark' ? EXCALIDRAW_DARK_THEME_FILTER : undefined;
}
