# cf-drop

**English** | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

A **personal, private data relay and collaboration platform** built on Cloudflare (Workers + Durable Objects + D1 + R2). Share files and notes, stream bytes over plain HTTP pipes, and edit Markdown, whiteboards and diagrams together in real time. Everything runs on the edge, with no server of your own to maintain.

![Dashboard with the upload composer](docs/screenshots/en/dashboard.png)

## Features

### Drop · share files and text
- **Many ways in**: text notes, single files, multiple files or a whole folder. Drag and drop, paste anywhere on the page, or use the phone's share sheet (PWA Share Target).
- **Chunked streaming uploads for large files**: 10 MB parts go straight to R2 with zero buffering in the Worker, and interrupted uploads are cleaned up.
- **Multi-file drops work as static sites**: `/f/<id>/` serves `index.html` / `README.md` automatically, or shows a directory listing.
- **Preview in the browser**:
  - Markdown (GFM, syntax highlighting, **Mermaid diagrams**)
  - **Read-only previews of Excalidraw (`.excalidraw`) and draw.io (`.drawio`) files**
  - Images, video, audio, PDF and HTML, each with "view / download source" links
  - `curl` / `wget` or `?raw=1` always return the raw content
- **HTTP Range resume support**, and admins can stream several drops as one `.tar` download.
- **Access control**: every drop is public or private. Admins can open anonymous drops temporarily, with a **quota and a time window**.
- **Isolation**: user-uploaded HTML / SVG is served with a CSP sandbox, so it can't use your cookies to call the admin API.
- **Admin console**: search, bulk delete, notes, storage stats and R2 reconciliation. The selected preview is kept in the URL, so the back button on a phone returns to the list.
- **New boards and in-place editing** (admin): create an Excalidraw whiteboard or a draw.io diagram from the home page and open it in a full-screen editor. Existing text, Markdown, `.excalidraw` and `.drawio` files have an "Edit" button that saves back to the same file.

![Drops list with a Markdown preview](docs/screenshots/en/drops.png)

### Live · real-time collaboration
- **Markdown**: multi-user editing (Yjs + CodeMirror 6) with shared cursors and selections, and a live side-by-side preview.
- **Excalidraw whiteboard**: draw together in real time (synced with Yjs) and see other people's cursors. Images are limited to 1 MB each. Fonts are self-hosted with the site.
- **draw.io**: a lease lock lets one person edit at a time while everyone else watches.
- **Chat**: talk inside the room; the log is archived as `.jsonl`.
- **Controls**: an optional join password; admins can remove people and end the session. `⌘/Ctrl+S` or the Save button writes back to the original file. Each file has at most one active Live session.
- **Guests can save too**: on a guest's first save the server issues a key, kept in the browser's sessionStorage, so they can keep saving over the file. As soon as an admin saves or ends the room, every guest key is revoked and the file is locked for guests.
- **Rename**: click the file name at the top left of the Live page to rename it (the folder and extension stay). Admins can always rename; for files created by an anonymous upload, a guest holding a save key can rename until an admin saves.

![Live Markdown editor with preview](docs/screenshots/en/live-markdown.png)

### HTTP Pipe · streaming pipes
- `PUT` to write, `GET` to consume over a long-lived connection; many consumers can subscribe at once, and a **30 MB ring buffer** replays recent data for late joiners.
- Optionally persisted to R2. The browser console shows the stream as text or hex.

![Pipe console](docs/screenshots/en/pipe.png)

### Also
- **English, Chinese and Japanese UI**: the language follows your browser settings, and anything else falls back to English. To force one, set `localStorage['cf-drop-lang']` to `en`, `zh` or `ja`.
- **Responsive and installable (PWA)**: a sidebar on desktop, a drawer and bottom sheets on phones, light and dark themes.
- **Two ways to authenticate**: a cookie session in the browser; `Authorization: Bearer` or `X-Password` from the CLI.
- **One-click migration from the old version**: reuses the existing R2 objects without copying them.

## Deploy (GitHub Actions)

1. In Cloudflare, create a D1 database named `cf-drop` (note its `database_id`) and an R2 bucket named `cf-drop`. Create an API token with edit access to Workers, D1 and R2, and note your Account ID.
2. In GitHub **Settings → Secrets and variables → Actions**, add these secrets:
   - `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `D1_DATABASE_ID`
   - `PASSWORD` (optional): the admin password. If you leave it out, set it in the Worker's **Variables and Secrets** in the Cloudflare dashboard.
3. Push to `main`, or run **Deploy to Cloudflare Workers** by hand. The workflow builds, runs the database migrations and deploys.

Local development, tests and a code map are in [DEVELOPMENT.md](DEVELOPMENT.md) (in Chinese); the product design is in [docs/PRD.md](docs/PRD.md).

Screenshots are produced by `SCREENSHOTS=1 pnpm e2e e2e/screenshots.spec.ts`, or by the **README screenshots** workflow.
