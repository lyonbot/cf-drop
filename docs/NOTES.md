# cf-drop Living Engineering Notes

> Keep this document concise and current. Prune superseded items at the end of each phase (git holds history).

## Phase Ledger

| Phase | Scope | Status | Verification |
|---|---|---|---|
| Phase 1 | Foundation, Kysely + D1 schema, Auth/XSS isolation, Hono RPC, shadcn/ui Shell, Workbox PWA | Done | `vitest` (5/5), `e2e/phase1.spec.ts` (6/6) |
| Phase 2 | Drop module (10MB multipart, static sites, MD render, Range, admin) | Next | — |
| Phase 3 | HTTP Pipe module (PipeDO 30MB ring buffer, R2 persistence, console) | Pending | — |
| Phase 4 | Live Collaboration (Markdown Yjs, tldraw, draw.io, chat) | Pending | — |
| Phase 5 | Legacy DB migration, R2 reconciliation & full regression | Pending | — |

## Runtime & Dev Conventions

- **Ports**: Wrangler dev `127.0.0.1:8787`; Vite dev `5273` (never bind `5173`).
- **Local D1 Migration**: `pnpm db:migrate:local` (`wrangler d1 migrations apply cf-drop --local --yes`).
- **E2E Proxy Bypass**: Local Playwright tests require `NO_PROXY=127.0.0.1,localhost` so HTTP requests to Wrangler do not route through system proxy.

## Active Engineering Lessons

- **pnpm v12 Build Scripts**: Native packages (`esbuild`, `workerd`) require `allowBuilds` in `pnpm-workspace.yaml`.
- **Hono RPC + Workers Types**: `src/env.ts` imports `@cloudflare/workers-types` via `import type` and `src/app.ts` calls `ASSETS.fetch(urlString)` so `hc<AppType>` in `web/` (`types: ["vite/client"]`) compiles cleanly without DOM vs Workers global conflicts.
- **Static Site XSS Isolation**: Cookie `Path=/api` alone is insufficient on same-origin `/f/:slug/*`; enforce `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups allow-downloads allow-modals allow-presentation` (no `allow-same-origin`) + `X-Content-Type-Options: nosniff` + `Access-Control-Allow-Origin: *` on public `/f/` assets, paired with `X-Requested-With: cf-drop`, non-`null` `Origin`, and non-`/f/` `Referer` validation in `/api/admin/*`.
- **Local HTTP Cookies**: Set cookie `Secure` flag dynamically from request protocol (`https` / `x-forwarded-proto`) so local `http://127.0.0.1:8787` sessions persist in Chromium.
- **Constant-Time Password Check**: SHA-256 hash both inputs before `crypto.subtle.timingSafeEqual` (with pure-JS fallback when running inside Node Vitest) to avoid length-mismatch throws.
