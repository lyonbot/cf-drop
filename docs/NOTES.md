# cf-drop Living Engineering Notes

> Concise, up-to-date engineering ledger and active runtime invariants.

## Phase Ledger

| Phase | Scope | Status | Verification |
|---|---|---|---|
| Phase 1 | Foundation, Kysely + D1 schema, Auth/XSS isolation, Hono RPC, shadcn/ui Shell, Workbox PWA | Done | `vitest` (5/5), `e2e/phase1.spec.ts` (6/6) |
| Phase 2 | Drop module (10MB multipart, static sites, MD render, Range, CAS anon quota, admin) | Done | `vitest` (8/8), `e2e/phase2.spec.ts` (6/6) |
| Phase 3 | HTTP Pipe module (PipeDO 30MB ring buffer, R2 multipart archive, console Text/Hex) | Done | `vitest` (10/10), `e2e/phase3.spec.ts` (3/3) |
| Phase 4 | Live Collaboration (Markdown Yjs+CM6, tldraw `@tldraw/sync`, draw.io lease lock, chat `.jsonl`) | Done | `vitest` (11/11), `e2e/phase4.spec.ts` (3/3) |
| Phase 5 | Legacy DB migration, R2 reconciliation & full regression | Done | `vitest` (11/11), `e2e` (19/19) |

## Runtime & Dev Conventions

- **Ports**: Wrangler dev `127.0.0.1:8787`; Vite dev `5273` (never bind `5173`).
- **Local D1 Migration**: `pnpm db:migrate:local` uses `wrangler d1 migrations apply cf-drop --local -y`.
- **E2E Proxy Bypass**: Local Playwright tests use `NO_PROXY=127.0.0.1,localhost`.

## Active Invariants

- **pnpm v12 Build Scripts**: Native packages (`esbuild`, `workerd`) require `allowBuilds` in `pnpm-workspace.yaml`.
- **Hono RPC + Workers Types**: `src/env.ts` imports `@cloudflare/workers-types` via `import type` and `src/app.ts` calls `ASSETS.fetch(urlString)` so `hc<AppType>` compiles cleanly without DOM conflicts.
- **Static Site XSS Isolation**: `/f/:slug/*` sets `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups allow-downloads allow-modals allow-presentation` (no `allow-same-origin`) + `X-Content-Type-Options: nosniff` + `Access-Control-Allow-Origin: *` (public only), paired with `X-Requested-With: cf-drop`, non-`null` `Origin`, and non-`/f/` `Referer` checks on `/api/admin/*`.
- **Cookie `Path=/api` vs WebSocket `/live/:id`**: `/live/:id` WebSocket upgrades authenticate Admin identity via signed short-lived `live-admin:<liveId>` tickets minted by `POST /api/live/:liveId/ticket`.
- **R2 Multipart Rules**: `PipeDO` flushes fixed `5MB` parts (`BadUpload 10048` requires uniform non-final part sizes) and streams via `FixedLengthStream` + `.slice()`.
- **Frontend Bundle Hygiene**: All admin pages, `PipePage`, `LivePage`, and all three Live editors are `React.lazy` split; `MarkdownViewer` uses `highlight.js/lib/core` with 14 registered languages; `fflate` loads dynamically only on ZIP pack; entry JS is ~191 KB gzip.
- **tldraw DO Hibernation**: `LiveRoomDO` uses `@tldraw/sync-core` `DurableObjectSqliteSyncWrapper` + `SQLiteSyncStorage` + `onSessionSnapshot` on WebSocket attachments for seamless hibernation resume.
- **Zero-Copy Legacy Migration & R2 Reconciliation**: `migrateLegacyUploadRecords` reuses original `upload_record.files[].path` directly as `r2_key` and writes message-only rows to `note.md`; `cleanupOrphanR2Keys` re-verifies against D1 (`file_items`, `live_sessions`, `pipes`) before deleting R2 objects.
- **tldraw License Gate**: `@tldraw/editor` blanks the editor 5s after mount on non-loopback https without a license key (`LicenseProvider.tsx`); production builds must set `VITE_TLDRAW_LICENSE_KEY` (CI secret `TLDRAW_LICENSE_KEY`). Local http never reproduces it.
- **TLSocketRoom socket identity**: `asWebSocketMinimal` caches one wrapper per raw WebSocket; a fresh wrapper per call makes `TLSocketRoom` drop messages as "superseded socket".
