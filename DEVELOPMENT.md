# 开发指南

## 常用命令

```bash
pnpm install
pnpm db:migrate:local      # 本地 D1 迁移
pnpm dev                   # 构建前端 + wrangler dev (127.0.0.1:8787)
pnpm dev:web               # 仅 Vite 前端 (5273，代理到 8787)
pnpm typecheck
pnpm test                  # vitest
pnpm e2e                   # Playwright（需代理绕过，脚本已设置 NO_PROXY）
```

- 管理密码：`.dev.vars` 中 `PASSWORD=your-password`（E2E 使用 `test-admin-password`）。
- 白板 license：本地（http / localhost）无需 key；生产构建通过 `VITE_TLDRAW_LICENSE_KEY` 注入（[.github/workflows/deploy.yml](.github/workflows/deploy.yml)）。

## 代码地图

| 区域 | 路径 |
|---|---|
| Worker 入口 / 路由装配 | `src/index.ts`、`src/app.ts` |
| Drop（上传、`/f/:slug` 分享） | `src/routes/upload.ts`、`src/routes/drop.ts`、`src/lib/markdown-page.ts` |
| 管理端 API | `src/routes/admin-*.ts` |
| Live 房间（Yjs / tldraw / draw.io） | `src/durable-objects/live-room-do.ts`、`src/routes/live.ts` |
| Pipe | `src/durable-objects/`、`src/routes/pipe.ts`、`src/lib/ring-buffer.ts` |
| 前端页面 | `web/src/pages/` |
| 预览组件（Markdown / tldraw / draw.io / Mermaid） | `web/src/components/drop/`、`web/src/lib/mermaid.ts` |
| Live 编辑器 | `web/src/components/live/` |
| E2E | `e2e/` |

设计背景与不变量：[docs/PRD.md](docs/PRD.md)、[docs/NOTES.md](docs/NOTES.md)。
