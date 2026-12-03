# cf-drop Living Engineering Notes

> Keep this document concise and current. Prune superseded items at the end of each phase (git holds history).

## Phase Ledger

| Phase | Scope | Status | Verification |
|---|---|---|---|
| Phase 1 | Foundation, Kysely + D1 schema, Auth/XSS isolation, Hono RPC, shadcn/ui Shell, Workbox PWA | Done | `vitest` (5/5), `e2e/phase1.spec.ts` (6/6) |
| Phase 2 | Drop module (10MB multipart, static sites, MD render, Range, CAS anon quota, admin) | Done | `vitest` (8/8), `e2e/phase2.spec.ts` (6/6) |
| Phase 3 | HTTP Pipe module (PipeDO 30MB ring buffer, R2 multipart archive, console Text/Hex) | Done | `vitest` (10/10), `e2e/phase3.spec.ts` (3/3) |
| Phase 4 | Live Collaboration (Markdown Yjs, tldraw, draw.io, chat) | Next | — |
| Phase 5 | Legacy DB migration, R2 reconciliation & full regression | Pending | — |

## Runtime & Dev Conventions

- **Ports**: Wrangler dev `127.0.0.1:8787`; Vite dev `5273` (never bind `5173`).
- **Local D1 Migration**: `pnpm db:migrate:local` uses `wrangler d1 migrations apply cf-drop --local -y` (note `-y` / `--force`, not `--yes`).
- **E2E Proxy Bypass**: Local Playwright tests use `NO_PROXY=127.0.0.1,localhost`.

## Active Engineering Lessons

- **pnpm v12 Build Scripts**: Native packages (`esbuild`, `workerd`) require `allowBuilds` in `pnpm-workspace.yaml`.
- **Hono RPC + Workers Types**: `src/env.ts` imports `@cloudflare/workers-types` via `import type` and `src/app.ts` calls `ASSETS.fetch(urlString)` so `hc<AppType>` in `web/` compiles cleanly.
- **Static Site XSS Isolation**: `/f/:slug/*` enforces `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups allow-downloads allow-modals allow-presentation` (no `allow-same-origin`) + `X-Content-Type-Options: nosniff` + `Access-Control-Allow-Origin: *` (public only), paired with `X-Requested-With: cf-drop`, non-`null` `Origin`, and non-`/f/` `Referer` checks on `/api/admin/*`.
- **URL Dot-Segment Normalization**: Standard WHATWG `URL` collapses unencoded `..` before Worker `fetch()`; percent-encoded traversal (`/..%2f`, `/%2e%2e%2f`, `/..%5c`) reaches the Worker and is rejected with `400`.
- **R2 Multipart Rules**:
  - `PUT /api/upload/part` streams `req.raw.body` through `FixedLengthStream(contentLength)` with zero Worker buffering.
  - R2/Miniflare (`BadUpload 10048`) requires ALL non-final multipart parts to share the exact same byte size (`>= 5MB`) and the final part to be `<= partSize`; `PipeDO` flushes fixed `5MB` parts and handles `< 5MB` tails on close.
- **DO Streaming Isolation & Slow Consumers**: Yield `.slice()` chunks from `ChunkedRingBuffer` across `workerd` stream boundaries, keep R2 flushing async during `PUT` (backpressure only at `25MB` watermark), and proactively close lagging subscriber `ReadableStreamDefaultController`s when `readOffset < headOffset` so TCP-paused consumers cannot stall writers.
