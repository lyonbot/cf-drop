# Phase 4: Live Collaboration UX & Responsive Interaction Specification

> **Document Target**: `docs/PHASE4_LIVE_SPEC.md`  
> **Scope**: Frontend Workspace Shell, Toolbar, Three Collaborative Editors (`markdown` / `tldraw` / `drawio`), Discussion Panel, WebSocket Lifecycle, Access Gates & Terminal States for `/live/:liveId`.  
> **Design System Baseline**: Tailwind CSS v4 + shadcn/ui (`tweakcn` tokens in `web/src/index.css`), Lucide Icons (`lucide-react`), `DM Sans` (`--font-sans`), `Geist Mono` (`--font-mono`), `--radius: 1rem`, `sonner` toasts, `useTheme()` (`light` / `dark`), `ResponsiveModal`, `Sheet`, `AlertDialog`, `Tabs`, `Badge`, `DropdownMenu`, `Popover`.

---

## 1. Design System Alignment & Breakpoint Matrix

### 1.1 Existing Tokens & Component Primitives
All Live UI surfaces MUST consume semantic tokens from `web/src/index.css` rather than raw hex colors:
- **Surfaces**: `bg-background`, `bg-card`, `bg-popover`, `bg-muted`, `border-border`
- **Typography**:
  - Primary UI & Chat copy: `font-sans` (`DM Sans`)
  - Code, file paths, keyboard shortcut hints, timestamps, XML fallback source: `font-mono` (`Geist Mono`)
- **Primitives to Reuse**:
  - `ResponsiveModal` (`web/src/components/layout/ResponsiveModal.tsx`): Desktop (`>= 768px`) renders centered `Dialog`; Mobile (`< 768px`) renders bottom `Drawer` (vaul).
  - `AlertDialog`, `Sheet`, `Popover`, `MarkdownViewer`, `LoginModal`.

### 1.2 Responsive Breakpoints
| Tier | Viewport Width | Workspace Shell Behavior |
|---|---|---|
| **Desktop Wide** | `>= 1024px` (`lg:`) | Full 2-column workspace (`Editor Flex-1` + collapsible `w-80` Chat sidebar); Markdown defaults to **Split** mode (`50% / 50%`); Toolbar shows full labels + shortcuts. |
| **Tablet / Compact Desktop** | `768px – 1023px` | Toolbar compacts secondary action text; Markdown defaults to **Edit-only**; Chat opens as a `w-80` right `Sheet` overlay so the editor retains `>= 480px` width. |
| **Mobile** | `< 768px` | Edge-to-edge `h-dvh` stack; Toolbar compresses into `48px` primary bar with overflow `DropdownMenu`; Markdown uses **Edit / Preview** `Tabs` (no dual split pane); Chat opens in `Sheet`; Modals automatically become bottom `Drawer`. |

---

## 2. Full-Viewport Live Workspace Shell (`/live/:liveId`)

In `web/src/App.tsx`, `/live/:liveId` MUST be matched **outside** `<AppShell>` so it renders as a true edge-to-edge `h-dvh w-full flex flex-col overflow-hidden overscroll-none bg-background text-foreground` (`data-testid="live-workspace"`).

- **Main Stage Row**: `min-h-0 flex-1 flex overflow-hidden relative`
- **Editor Container**: `min-w-0 min-h-0 flex-1 flex flex-col relative overflow-hidden` (`data-testid="live-editor-stage"`)

---

## 3. Top Collaboration Toolbar (`LiveToolbar`)

Height: `h-12` (`48px`) on Mobile, `h-13` (`52px`) on Desktop (`px-2.5 md:px-4`, `border-b bg-background/95 backdrop-blur z-30 shrink-0`).

### 3.1 Left Zone
1. **Back / Exit Link** (`data-testid="live-exit-link"`): `ArrowLeft` icon button; Admin navigates to `/admin/live` or `/admin/drops`, Guest navigates to `/`.
2. **File Name + Editor Badge**:
   - `data-testid="live-filename"`: truncated file name (`relative_path`).
   - `data-testid="live-editor-badge"`: `Markdown` / `tldraw` / `draw.io`.
3. **WebSocket Status Pill** (`data-testid="live-ws-status"`, `data-status="connecting|connected|reconnecting|ended|kicked"`): colored dot + status label (`连接中` / `已连接` / `重连中` / `已结束` / `已移出`).

### 3.2 Right Zone
1. **Presence Avatars & Popover/Drawer** (`data-testid="live-presence-trigger"` -> `data-testid="live-presence-popover"`):
   - Overlapping avatar stack + count.
   - Opens Popover (Desktop) or Bottom Drawer (Mobile):
     - Role badge (`管理员` / `访客`) + Inline Nickname editor (`live-nickname-input`, `live-nickname-save`, Enter to save, persisted in `localStorage`).
     - Online Members list (`live-member-list`, `live-member-item-${sessionId}`).
     - Admin Kick action on Guests (`live-kick-button-${sessionId}`) -> confirmation -> WS Close `4001`.
2. **Copy Invite Link** (`live-copy-link-button`): copies `${origin}/live/${liveId}`.
3. **Theme Toggle** (`live-theme-toggle`): light/dark switch synced with editors.
4. **Chat Toggle + Unread Badge** (`live-chat-toggle`, `live-chat-unread-badge`): always accessible in toolbar on Desktop & Mobile.
5. **Admin-Only Controls**:
   - **Save Status & Button** (`live-save-status`, `live-save-button`, `Cmd/Ctrl + S`): shows dirty/saving/saved state and writes back to R2 + updates D1 sizes.
   - **End Room Button** (`live-end-room-button`) -> `AlertDialog` (`live-end-room-dialog`, `live-end-room-cancel`, `live-end-room-confirm`) -> saves file, archives `.jsonl` chat, closes WS with `4000`.
6. **Mobile Overflow Menu (`< 768px`)** (`live-mobile-more-button`): houses Copy Link, Theme Toggle, Save, and End Room on compact screens.

---

## 4. Editor 1: Markdown (`Yjs + CodeMirror 6 + y-codemirror.next`)

- **Modes**: Desktop `split` / `edit` / `preview` (`md-mode-switcher`, default `split`); Mobile `edit` / `preview` (`md-mobile-tabs`, default `edit`, split hidden).
- **Sub-toolbar** (`md-subtoolbar`): Formatting bar (`md-format-bar`: `md-format-bold`, `md-format-italic`, `md-format-code`, `md-format-heading`, `md-format-link`, `md-format-table`) + Mode switcher + Scroll sync toggle (`md-scroll-sync-toggle`).
- **CodeMirror 6 & Yjs Awareness**: `Geist Mono`, line wrapping, synced light/dark theme, deterministic colored awareness selections/carets/name labels. Preview reuses `MarkdownViewer` inside `md-preview-pane`.

---

## 5. Editor 2: ~~tldraw Canvas~~ (superseded by Excalidraw, see [ADR 0001](adr/0001-replace-tldraw-with-excalidraw.md))

- **Full-Bleed Container** (`tldraw-container`): `min-h-0 flex-1 relative w-full h-full overflow-hidden touch-none select-none` + bottom safe-area padding.
- **Asset Store**: uploads media via `POST /api/live/:liveId/assets` with loading/success/error toast (`tldraw-upload-indicator`).
- **Read-Only on End**: `editor.updateInstanceState({ isReadonly: true })` when ended; preserves tldraw open-source watermark.

---

## 6. Editor 3: draw.io Canvas (`embed.diagrams.net` + Lease Lock)

- **Lock Status Banner** (`drawio-lock-banner`, `data-lock-state="unlocked|self|other|ended"`):
  - `unlocked`: `"无人编辑 — 点击申请编辑"` + `drawio-acquire-lock`
  - `self`: `"你正在编辑 (心跳续租中)"` + `drawio-release-lock` (10s heartbeat, 30s server TTL)
  - `other`: `"只读同步中 — 当前由 ${holderName} 编辑"` + Admin `drawio-takeover-lock`
  - `ended`: `"协作已结束 — 当前为只读归档视图"` + `drawio-download-xml`
- **`postMessage` Bridge** (`drawio-iframe`): handles `init` -> `load`, `autosave` -> debounced `drawio:xml:update`, `save` -> update + Admin save, `exit` -> release lock. Non-holders see `drawio-readonly-overlay`.
- **Offline/Blocked Fallback** (`drawio-fallback-view`): if `embed.diagrams.net` fails/times out (8s), shows `drawio-fallback-retry`, `drawio-fallback-download`, and synchronized XML inspector/editor (`drawio-fallback-xml`).

---

## 7. Persistent Discussion / Chat Panel (`LiveChatPanel`)

- **Desktop (`>= 1024px`)**: Collapsible `w-80` right sidebar (`live-chat-sidebar`), open by default.
- **Mobile/Tablet (`< 1024px`)**: Right `Sheet` drawer (`live-chat-sheet`), closed by default, sticky composer above keyboard.
- **Reconnect Backfill**: sends `chat:sync { sinceId }` on reconnect and deduplicates by `id`; increments `live-chat-unread-badge` when closed.
- **Composer**: `live-chat-input` (Enter sends, Shift+Enter newline, IME composition safe) + `live-chat-send`.

---

## 8. Access Gates & Terminal States

- **Private Parent Record (`403`)**: `live-gate-private` with Admin Login CTA (`live-private-login-button`) and Home link (`live-private-home-button`).
- **Password Gate**: `live-gate-password` (`live-password-input`, `live-password-error`, `live-password-submit`); stores short-lived ticket in `sessionStorage` (`cf-drop:live-ticket:${liveId}`).
- **Kicked (`4001`)**: `live-terminal-kicked` (`live-kicked-home-button`), auto-reconnect strictly suppressed.
- **Ended (`4000` / `ended`)**: `live-ended-banner` with `live-ended-download-file` and `live-ended-download-chat` (`.jsonl`), editor + chat rendered read-only.
