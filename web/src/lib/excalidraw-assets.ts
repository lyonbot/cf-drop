/**
 * Serve Excalidraw fonts from our own origin (copied into dist/excalidraw-assets by
 * web/vite.config.ts) instead of the default public CDN, which may be slow or blocked.
 * Import this module before rendering <Excalidraw>.
 */
(window as unknown as { EXCALIDRAW_ASSET_PATH?: string }).EXCALIDRAW_ASSET_PATH =
  `${window.location.origin}/excalidraw-assets/`;

export {};
