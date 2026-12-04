# 0001 — Replace tldraw with Excalidraw for Live whiteboards

## Context
- `tldraw` 4+/5 requires a license key in production: on non-loopback https without a key the editor renders blank 5s after mount (`LicenseProvider.tsx`). Older 2.x/3.x releases carry the same tldraw license, so downgrading is not a way out.
- `@excalidraw/excalidraw` is MIT.

## Decision
- Editor type `tldraw` → `excalidraw`; file format `.tldr` → `.excalidraw`.
- Live sync reuses the Markdown Yjs channel instead of a dedicated socket/room library:
  - state: `Y.Map('elements')` (element id → element, last-writer-wins by `version`/`versionNonce`) and `Y.Map('files')` (images as data URLs, ≤1MB each);
  - cursors: Yjs awareness → Excalidraw `collaborators`;
  - persistence: the same `yjs_updates` table as Markdown.
- Previews (admin drops pane, share page, ended Live) use a read-only `<Excalidraw>`.

## Consequences
- Existing `.tldr` files and `tldraw` Live sessions are no longer rendered or editable (downloadable only).
- Excalidraw ships ~1MB gz of lazy JS (plus its bundled mermaid-to-excalidraw); the service worker therefore precaches only the app shell.
- Excalidraw fonts are copied to `dist/excalidraw-assets/` at build and served from our origin.

## Code map
- Shared file/doc helpers: `shared/excalidraw-doc.ts`
- Room (Worker): `src/durable-objects/live-room-do.ts`
- Editor / preview: `web/src/components/live/LiveExcalidrawEditor.tsx`, `web/src/components/drop/ExcalidrawPreview.tsx`
- Yjs socket binding shared with Markdown: `web/src/hooks/use-yjs-ws-binding.ts`
