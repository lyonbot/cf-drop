# cf-drop 重构版 产品需求文档（PRD）

## 1. 产品概述与架构定位

`cf-drop` 是部署在 Cloudflare 全家桶（Workers + Durable Objects + D1 + R2）上的**个人私有数据中转与协作平台**。本次重构将旧版「简单文件/文本剪贴板」升级为模块化平台，包含三大业务模块：

1. **Drop（文件与文本分享）**：大文件 10MB 分片流式中转、多文件/静态站托管、Markdown 客户端自动渲染、HTTP Range 断点续传、可控匿名投递窗口。
2. **Live（实时共享编辑）**：基于 Durable Objects 的单文件 1:1 实时协作（Markdown / Excalidraw / draw.io）与持久化讨论区。
3. **HTTP Pipe（流式多播管道）**：基于 Durable Objects 的实时字节流 Pub/Sub 管道，支持 `PUT` 写入、`GET` 长连接消费、30MB 环形历史缓冲、R2 落盘及浏览器控制台。

### 核心设计原则
- **Phase 1 基座先行**：一阶段彻底锁定工程结构、D1 主表骨架（预留多用户 `user_id`）、鉴权与安全隔离边界、响应式 UI 基座及旧代码隔离策略；Phase 2–4 的模块内部实现细节由各模块负责人在本文档定下的契约边界内推进细化。
- **边缘流式零缓冲**：Worker 层避免将大文件或分片整体读入 128MB Isolate 堆内存，优先采用 `ReadableStream` 透传。
- **全量 R2 账本可核算**：所有 R2 写入入口（上传文件、Live 讨论区 `.jsonl`、Pipe 落盘）均在 D1 登记并支持后台全量对账。

---

## 2. 角色、鉴权与安全边界（Phase 1 定型）

### 2.1 角色定义
- **管理员（Admin）**：唯一特权用户（所有主表预留 `user_id` 字段，一期默认 `'admin'`，为后续多用户体系预留扩展口）。拥有全部模块的读写、删除、匿名配置、容量统计与数据迁移权限。
- **匿名访客（Guest）**：未登录用户。
  - **严格不可枚举**：禁止查询历史上传列表、Pipe 列表、R2 容量统计及系统配置详情；未登录公共配置接口仅返回匿名开关布尔状态与当前是否可投递。
  - **受控创建**：仅在管理员开启对应匿名开关且未超出配额/时间窗时，可匿名上传或新建 Pipe，成功后仅获知本次创建的资源 ID 与访问链接。
  - **受邀访问**：持有分享链接 `/f/:id`、Live 链接 `/live/:liveId`（及可选加入密码）或 Pipe 链接 `/pipe/:id` 的访客按各自规则访问。

### 2.2 管理员鉴权与静态站安全隔离（关键安全决策）
- **登录校验**：沿用环境变量/Secret `PASSWORD`（`wrangler.toml` / Cloudflare Secrets），校验采用恒定时间比对（`crypto.subtle.timingSafeEqual`）防时序攻击，登录接口附加失败限流策略。
- **双通道凭证**：
  1. **Web 端（Cookie Session）**：`POST /api/auth/login` 校验通过后签发 **HMAC-SHA256 签名 Stateless Token**，写入 `HttpOnly; Secure; SameSite=Lax` Cookie（有效期可配，如 7 天；Secret 派生自 `PASSWORD` 或独立 `SESSION_SECRET`）。
  2. **CLI / API 客户端**：支持 `Authorization: Bearer <token>` 或兼容旧版 `X-Password` 请求头，方便 `curl` 与脚本操作私有资源。
  3. **WebSocket 鉴权**：`/live/:liveId` 升级 WebSocket 时同源自动携带 Cookie 识别管理员身份；Guest 通过先验密码换取短效房间 Ticket 或在连接参数/首帧完成鉴权。
- **静态站托管 XSS 隔离（关键安全边界）**：
  - 由于 `/f/:id/*` 支持托管用户上传的 HTML / SVG 等静态资源，若与管理后台同源且 Cookie 全局生效，恶意静态页面中的脚本可能借 Cookie 调用管理接口。
  - **强制隔离策略**：
    1. 将管理端写/敏接口集中于 `/api/admin/*`，Cookie 设置 **`Path=/api`**（或同时要求所有 `/api/admin/*` 状态变更及敏感读请求校验自定义头 `X-Requested-With: cf-drop` 与同源 `Origin`），使直接导航或普通子资源无法伪造管理请求。
    2. `/f/:id/*` 响应默认附加防御性响应头（如 `X-Content-Type-Options: nosniff`；针对非 HTML 站点模式或明确需要沙盒的预览按需加注 CSP）。

---

## 3. 核心数据模型骨架（D1 + R2 账本，Phase 1 定型）

> 一期全部主表均预留 `user_id TEXT NOT NULL DEFAULT 'admin'` 并建立对应索引；时间统一使用 Unix 毫秒时间戳（`INTEGER`）。

### 3.1 D1 核心表结构草案

```sql
-- 1. 上传批次主表（一次分享/文本笔记对应一条 Record）
CREATE TABLE upload_records (
  id TEXT PRIMARY KEY,                          -- 随机短 ID（如 nanoid/base36）
  slug TEXT NOT NULL UNIQUE,                    -- 对外访问标识（/f/:slug）
  user_id TEXT NOT NULL DEFAULT 'admin',
  note TEXT NOT NULL DEFAULT '',                -- 附加说明/摘要（搜索与列表预览用）
  total_size INTEGER NOT NULL DEFAULT 0,        -- 有效文件总字节数
  is_public INTEGER NOT NULL DEFAULT 1,         -- 1: 公共可读, 0: 仅管理员
  status TEXT NOT NULL DEFAULT 'pending',       -- 'pending' | 'active' | 'deleting'
  is_anon INTEGER NOT NULL DEFAULT 0,           -- 是否匿名投递产生
  anon_epoch INTEGER NOT NULL DEFAULT 0,        -- 所属匿名开放轮次
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_records_user_created ON upload_records(user_id, created_at DESC);

-- 2. 文件明细表（UploadRecord 1:N FileItem）
-- 注：纯文本笔记统一建模为 1 条 Record + 1 个 FileItem（如 relative_path = 'note.md' 或 'note.txt'，正文存入 R2）
-- 从而天然支持客户端 Markdown 渲染、Range 下载、发起 Live 协作及 R2 容量统一核算
CREATE TABLE file_items (
  id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES upload_records(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL DEFAULT 'admin',
  kind TEXT NOT NULL DEFAULT 'file',            -- 'file' | 'text'
  relative_path TEXT NOT NULL,                  -- 规范化相对路径（如 'assets/app.js' 或 'note.md'）
  r2_key TEXT NOT NULL UNIQUE,                  -- R2 物理 Key（与外部路径隔离，兼容旧数据保留原 key）
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  upload_status TEXT NOT NULL DEFAULT 'uploading', -- 'uploading' | 'completed' | 'aborted'
  r2_upload_id TEXT,                            -- Multipart UploadId（上传完成后置空）
  expires_at INTEGER,                           -- 未完成分片超时清理时间戳
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(record_id, relative_path)
);
CREATE INDEX idx_files_record ON file_items(record_id);
CREATE INDEX idx_files_cleanup ON file_items(upload_status, expires_at);

-- 3. 实时协作会话表（FileItem 1:1 active LiveSession）
CREATE TABLE live_sessions (
  id TEXT PRIMARY KEY,                          -- liveId，访问路径 /live/:id
  file_item_id TEXT NOT NULL REFERENCES file_items(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL DEFAULT 'admin',
  editor_type TEXT NOT NULL,                    -- 'markdown' | 'excalidraw' | 'drawio'
  password_hash TEXT,                           -- 可选加入密码哈希
  status TEXT NOT NULL DEFAULT 'active',        -- 'active' | 'ended'
  chat_r2_key TEXT,                             -- 结束落盘的讨论区 .jsonl R2 Key
  chat_size_bytes INTEGER NOT NULL DEFAULT 0,   -- 讨论区文件大小（计入总容量）
  created_at INTEGER NOT NULL,
  ended_at INTEGER
);
-- 强制约束：同一 FileItem 同时最多仅允许 1 个 active 状态的 LiveSession
CREATE UNIQUE INDEX idx_live_active_file
  ON live_sessions(file_item_id)
  WHERE status = 'active';
CREATE INDEX idx_live_user ON live_sessions(user_id, created_at DESC);

-- 4. HTTP Pipe 管道表
CREATE TABLE pipes (
  id TEXT PRIMARY KEY,                          -- 管道标识，访问路径 /pipe/:id
  user_id TEXT NOT NULL DEFAULT 'admin',
  status TEXT NOT NULL DEFAULT 'active',        -- 'active' | 'closed'
  is_anon INTEGER NOT NULL DEFAULT 0,
  anon_epoch INTEGER NOT NULL DEFAULT 0,
  total_bytes_written INTEGER NOT NULL DEFAULT 0, -- 累计写入流量（用于匿名限额核算）
  r2_key TEXT,                                  -- 落盘对象 Key：pipe_YYMMDD_HHMM_<sanitizedName>
  r2_size_bytes INTEGER NOT NULL DEFAULT 0,     -- 落盘文件实际大小（计入总容量）
  created_at INTEGER NOT NULL,
  closed_at INTEGER
);
CREATE INDEX idx_pipes_user_created ON pipes(user_id, created_at DESC);

-- 5. 系统配置与匿名配额表
-- Key 示例：'anon_upload', 'anon_pipe'
-- value_json 示例：
-- { "enabled": true, "epoch": 3, "limitBytes": 524288000, "usedBytes": 10485760, "reservedBytes": 0, "expiresAt": 1735689600000 }
CREATE TABLE system_settings (
  key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL DEFAULT 'admin',
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
```

### 3.2 R2 容量统计全覆盖与对账机制
- **实时毫秒级聚合**：后台容量面板直接从 D1 汇总三类真实已落盘对象字节数：
  $$\text{Total R2 Bytes} = \sum \text{file\_items.size\_bytes}\ (\text{completed}) + \sum \text{live\_sessions.chat\_size\_bytes} + \sum \text{pipes.r2\_size\_bytes}$$
- **变更同步原则**：
  - Live 手动保存或结束写回 R2 覆盖原文件时，必须同步更新对应 `file_items.size_bytes` 与所属 `upload_records.total_size`。
  - 管理员单独删除 Live 讨论区时，同步删除 `chat_r2_key` 并将 `chat_size_bytes` 置 `0`。
  - 批量删除 `upload_records` 时，级联删除关联的 `file_items`、`live_sessions` 及其全部 R2 文件和讨论区 `.jsonl`。
- **兜底对账与防泄漏**：
  - 管理员后台提供「R2 存储对账」功能：分页遍历 `R2.list()` 与 D1 已知 Key 集合比对，识别并按确认清理无主孤儿对象。
  - R2 存储桶配置基础设施生命周期规则：`AbortIncompleteMultipartUpload`（1 天自动中止未完成分片），防止异常中断的 Multipart 分片造成隐性存储占用。

---

## 4. 工程基座、UI 规范与旧代码策略（Phase 1 定型）

### 4.1 工程架构与绑定规划
- **后端**：Cloudflare Workers + Hono + TypeScript + Zod + Hono RPC（导出 `AppType` 供前端 `hc<AppType>` 端到端类型安全调用）。
- **前端**：React 19 + Vite + Tailwind CSS + shadcn/ui + Workbox PWA。
- **Wrangler 绑定更新**（基于现存 `wrangler.toml`）：
  - 保留 `DB`（D1）、`MY_BUCKET`（R2）、`ASSETS`（静态资源托管）、`PASSWORD`（管理员密码）。
  - 新增 `LIVE_ROOM_DO`（`LiveRoomDO`）与 `PIPE_DO`（`PipeDO`）Durable Objects 绑定及 `migrations` 配置（**推荐使用 SQLite-backed DO `new_sqlite_classes`** 以突破传统 KV 单 Key 128KB 限制）。
  - 启用 `[triggers] crons = ["0 * * * *"]` 用于超时未完成分片与过期临时状态兜底清理。

### 4.2 响应式 UI 基座与交互规范
- **组件与主题**：使用 Tailwind CSS + shadcn/ui，初始化执行指定主题：
  `pnpm dlx shadcn@latest add https://tweakcn.com/r/themes/cmho4nr9l000h04l1gu419ckw`
- **双端自适应容器（Phase 1 统一封装）**：
  - `AppShell`：桌面端（`>= md`）展示左侧固定可折叠 `Sidebar`；移动端（`< md`）收起为顶栏触发的 `Sheet` 侧边抽屉。
  - `ResponsiveModal`：桌面端渲染居中 `Dialog`；移动端自动降级为底部弹出 `Drawer / Bottom Sheet`。
- **欢迎页骨架（未登录态）**：
  - 卡片式简洁布局，仅根据匿名权限状态展示可用入口：
    - 若开启匿名上传：高亮上传大卡片，支持点击选文件/文件夹、全局拖拽、全局 `Ctrl/Cmd + V` 粘贴；完成后展示本次 `slug` 与公共分享链接。
    - 若开启匿名创建 Pipe：展示管道快速入口卡片，输入管道名直接进入 `/pipe/:id` 控制台。
    - 页面顶角/入口处常驻管理员登录按钮（打开登录 `ResponsiveModal`）。
- **PWA Share Target（Phase 1 接通基座）**：
  - 保留 `web/public/manifest.json` 中的 `/api/share_target/`（`POST multipart/form-data`）声明。
  - Workbox Service Worker 拦截 `/api/share_target/` 后，将 `title`/`text`/`url`/`files` 暂存至 IndexedDB 并 `302` 重定向至 `/?share=1`。前端挂载后消费暂存数据：若管理员已登录或匿名上传已开启则自动填入上传器；否则提示先登录管理员账号后继续上传。

### 4.3 旧代码备份与一次性迁移策略
1. **目录备份隔离**：Phase 1 启动时，将现存旧工程文件（`src/`、`web/`、`wrangler.toml`、`package.json`、`tsconfig.json`、`pnpm-lock.yaml` 等）整体归档至 `_legacy/` 目录并加入 `.gitignore`，保障新工程干净起步。
2. **仅参考不照搬的核心模块清单**：
   - `_legacy/src/stream-tarball.ts`：可寻址流式 Tarball 生成器（支持 Range）。
   - `_legacy/src/database.ts`：旧表 `upload_record`（`id, slug, uploader, ctime, size, files(JSON), message`）结构定义，用于 Phase 5 迁移映射。
   - `_legacy/web/src/utils/fileEntry.ts`：基于 `webkitGetAsEntry` 的文件夹递归遍历读取逻辑。
   - `_legacy/web/src/sw.ts`：Workbox Share Target 拦截存入 IndexedDB 流程。
3. **一次性无损迁移（Phase 5 实施）**：
   - 新系统上线后在管理后台提供「一键迁移旧数据」工具，幂等读取旧 `upload_record` 表并写入新 `upload_records` 与 `file_items`：
     - 原 `files` JSON 数组逐项映射为 `file_items`，**直接复用原 R2 `path` 作为 `r2_key`（免拷贝 R2 对象）**；
     - 若原 `message` 非空：写入新 `upload_records.note`（若记录无文件仅文本，则同步落盘或按纯文本 `FileItem` 迁移），迁移后重算容量总账。

---

## 5. 业务模块架构契约（Phase 2–4 核心技术决策）

> 以下明确各模块的核心架构边界与技术选型决策，模块内部精细交互由 Phase 2–4 开发时在契约框架内进一步完善。

### 5.1 模块一：文件与文本分享（Drop，Phase 2）

#### 5.1.1 核心功能范围
- **多形态输入**：文本笔记（纯文本/Markdown）、单文件、多文件、整文件夹递归读取、全局拖拽、全局粘贴。
- **多文件上传模式**：拖入多个文件或文件夹时，用户可选择：① **浏览器端打包为压缩包上传**（推荐 `fflate` 客户端生成 `.zip`，不耗费 Worker CPU）；② **多文件独立上传**（保留相对路径，支持托管静态站）。
- **公共访问 `/f/:id` 与 `/f/:id/*`**：
  - 单文件 Record：`/f/:id` 与 `/f/:id/:filename` 等价直出文件内容。
  - 多文件 Record：访问 `/f/:id` 或子目录路径时按序匹配 `index.html` -> `readme.md` / `README.md`；均未命中时展示文件目录索引页；请求不存在的具体路径返回 `404`。
  - **Markdown 客户端自动渲染**：目标文件为 `.md`、URL 无 `?raw=1` 且请求为现代浏览器 UA 时，返回轻量化 HTML 外壳并在客户端完成高亮与 GFM 渲染；非浏览器 UA（`curl` / `wget`）或携带 `?raw=1` 直接返回原始文本。
  - **Mermaid**：Markdown 中的 ```` ```mermaid ```` 代码块由 Pele（`pele/lazy`，按图类型按需加载）渲染为 SVG：SPA 内见 `web/src/lib/mermaid.ts`，服务端分享页通过 `web/src/mermaid-embed.ts`（产物 `/mermaid-embed.js`，CORS 头见 `web/public/_headers`）。
  - **Excalidraw / draw.io 预览**：`.excalidraw` / `.drawio` 在浏览器 UA 且无 `?raw=1` / `?download=1` 时，`src/routes/drop.ts` 返回 SPA 外壳并注入 `share-kind` meta，由 `web/src/pages/SharePreviewPage.tsx` 渲染只读画布（`ExcalidrawPreview` / `DrawioPreview`），页头提供“查看/下载源文件”；管理端预览复用同一组件（`web/src/components/drop/DropPreviewPane.tsx`）。draw.io 依赖 `embed.diagrams.net`。
  - **HTTP Range 与批量下载**：全文件支持 `Range` / `206 Partial Content`；管理员支持按关键词/文件名搜索、切换 `is_public`（设为私有后 `/f/:id/*` 仅管理员可访问）、批量删除与批量流式 Tarball 下载。

#### 5.1.2 大文件 R2 分片上传中转（内存零缓冲透传）
- **流程**：`POST /api/upload/init`（创建 `pending` Record 与 `uploading` FileItems，返回 `uploadId`）-> 并发上传分片 `PUT /api/upload/part`（推荐每片 **10MB**，适配 Workers 请求体限制且满足 R2 除末片外单片 `>= 5MB` 硬约束）-> `POST /api/upload/complete`（汇总 ETag 列表 `complete()`，激活 Record）或 `POST /api/upload/abort`。
- **Worker 内存控制（禁止整片缓冲）**：分片接口以 `Content-Type: application/octet-stream` 接收原始请求体，严禁调用 `arrayBuffer()` / `blob()` / `formData()`。后端通过 `MY_BUCKET.resumeMultipartUpload(r2Key, uploadId)` 获取句柄后，将流直接透传给 `uploadPart`：
  ```ts
  const contentLength = Number(c.req.header('content-length'));
  const fixedStream = c.req.raw.body!.pipeThrough(new FixedLengthStream(contentLength));
  const uploadedPart = await multipartUpload.uploadPart(partNumber, fixedStream);
  ```
  *(注：R2 SDK 接收 `ReadableStream` 时必须具备已知长度，使用 `FixedLengthStream` 配合强校验 `Content-Length` 可兼顾零缓冲与运行时稳定性。)*
- **未完成分片三层清理**：① 前端主动取消或页面关闭 `sendBeacon` 触发 `/abort`；② 每小时 Cron 扫描 D1 中 `upload_status = 'uploading' AND expires_at < now` 记录执行 `multipartUpload.abort()`；③ R2 Bucket `AbortIncompleteMultipartUpload` 1 天规则最终兜底。

#### 5.1.3 静态站相对路径与关键边界防护
- **相对路径加载修正**：当多文件 Record 访问 `/f/:id` 或子目录 `/f/:id/docs`（无尾部 `/`）且将渲染 `index.html` / 目录 `README.md` / 目录页时，服务端**必须返回 `302` 重定向至带尾部斜杠的规范路径 `/f/:id/` 或 `/f/:id/docs/`**，确保 HTML 内的 `./app.js`、`assets/style.css` 等相对路径正确解析到当前目录层级。
- **目录穿越防御**：上传阶段与访问阶段均需对 `relative_path` 做严格规范化（`\` 转 `/`、拒绝 `..`、`.`、空段、控制字符与 `\0`）；读取文件时**绝不直接拼接 URL 路径查 R2**，必须以 `(record_id, normalized_relative_path)` 精确匹配 D1 `file_items` 后再读取内部 `r2_key`。
- **匿名配额并发扣减（Reserve-Commit 模型）**：开启匿名上传或刷新配置时记录新 `epoch` 并重置 `usedBytes = 0, reservedBytes = 0`。并发上传采用 D1 条件更新预占配额（校验 `used + reserved + size <= limit` 且未过期），上传完成后转正并按实际字节校准差额，取消或超时则释放 `reservedBytes`；配额耗尽或到期即自动关闭开关。

---

### 5.2 模块二：实时共享编辑（Live Collaboration，Phase 4）

#### 5.2.1 核心功能范围与生命周期
- **1:1 绑定**：直接发起于单个支持类型的 `FileItem`（D1 部分唯一索引强制同一文件仅 1 个 `active` 会话），生成 `/live/:liveId` 与可选加入密码。
- **保存与自动回收**：协作状态驻留 `LiveRoomDO`，**不实时写回 R2**；仅当管理员点击保存 / `Cmd/Ctrl + S` 或 Live 结束时写回 R2 覆盖原文件。所有连接断开且空闲达 **30 分钟**，DO Alarm 自动终止房间并执行最终落盘。
- **独立讨论区**：每个 Live 配备实时留言板，结束时将全部消息导出为 `.jsonl` 存入 R2（计入容量），支持管理员单独删除或随 Live / File / Record 级联清理。
- **成本优化**：`LiveRoomDO` 使用 Cloudflare **WebSocket Hibernation API**（`this.ctx.acceptWebSocket`），无消息静默期间不产生活跃 DO 计费。

#### 5.2.2 三类编辑器技术选型建议
| 文件类型 | 推荐方案与协同协议 | 体验与 DO 架构要点 | 局限与应对边界 |
|---|---|---|---|
| **Markdown** | **Yjs + CodeMirror 6** (`y-codemirror.next`) + 分栏实时预览 | 源码 100% 保真，光标/选区实时感知；`LiveRoomDO` 作为 Authority 广播 Yjs Sync/Awareness 二进制帧，增量 Update 定期归并（`Y.mergeUpdates`）存 DO Storage。 | 预览复用 Drop 客户端 Markdown 渲染组件，保持样式一致。 |
| **Excalidraw** | **Yjs（`Y.Map` 元素表）+ Excalidraw `reconcileElements`** | 与 Markdown 共用 `LiveRoomDO` 的 Yjs 通道与 `yjs_updates` 持久化；元素按 `version`/`versionNonce` 合并，光标走 awareness；启动/保存以 `.excalidraw` JSON 读写 R2。取代 tldraw 的原因见 [ADR 0001](adr/0001-replace-tldraw-with-excalidraw.md)。 | 图片以 data URL 存入 Yjs，单张限 1MB；字体自托管于 `dist/excalidraw-assets/`。 |
| **draw.io** | **`embed.diagrams.net` iframe + 单写者编辑锁 + 实时广播预览** | draw.io 官方 iframe (`?embed=1&proto=json`) 仅提供全量 XML `load` / `autosave` 事件，**无操作级 CRDT 接口**，强行多人同时全量同步会导致相互覆盖与 Undo 栈/手势中断。 | **一期采用编辑锁（Lease Lock / 申请接管，带心跳超时自动释放）+ 全员实时只读视图同步**，兼顾稳定制图体验；二期如有强并发诉求再评估 `mxCell` 级 Diff。 |

#### 5.2.3 Live 关键边界处理
- **写回互斥**：`LiveRoomDO` 内对「手动保存」与「终止/30 分钟 Alarm 落盘」操作加串行异步队列锁，杜绝并发覆盖 R2 或状态撕裂。
- **断线重连**：前端采用带抖动指数退避重连，本地 CRDT 变更不丢失，重连后按协议增量同步；讨论区按最后 `messageId` 增量补齐。
- **踢人与终止**：管理员踢出某 Guest 时下发自定义 WS Close Code `4001`（前端禁止自动重连并提示被移出）；管理员终止房间时先完成文件写回与 `.jsonl` 归档，再广播终止事件并关闭全部连接（Close Code `4000`），前端切为只读结果页。
- **与 `is_public` 联动**：若所属 `UploadRecord` 被设为私有且管理员未放行，禁止新 Guest 加入该 Live。

---

### 5.3 模块三：HTTP Pipe 流式多播管道（Phase 3）

#### 5.3.1 核心功能范围与权限模型
- **实时多播**：`PUT /pipe/:id` 写入的任意字节流实时广播给全部在线 `GET /pipe/:id` 长连接；无 `PUT` 时 `GET` 挂起等待；默认断开重连不补发中间丢失数据。
- **浏览器交互控制台**：展示 `curl` 读写命令，提供在线 **Streaming Read** 与 **Write** 面板，支持 **Text / Binary（Hex 视图/块发送）** 模式切换（底层始终传输原始字节流）。
- **权限、配额与自动关闭**：管理员始终可建 Pipe；管理员可开启「允许匿名创建管道」并设定**总流量上限（MB）**与**开放时长**（到期不可新建，已存在未耗尽流量的 Pipe 仍可使用；流量耗尽拒绝新 `PUT` 并自动关停匿名创建）。若 Pipe 连续 **2 小时**无任何生产端与消费端连接，DO Alarm 自动关闭并完成最终落盘。

#### 5.3.2 30MB 环形缓冲区与 R2 落盘设计（受限 DO 128MB 内存 & 128KB KV）
- **分段定长内存 Ring Buffer**：禁止分配单块 30MB 连续 `ArrayBuffer`（易在 128MB DO 内存上限下引发拷贝卡顿与 OOM）。改为维护 **定长 `512KB` `Uint8Array` 分块循环队列**，按需分配（空管道占 0 字节），总数据上限严格封顶 `30MB`，每块标注全局递增字节区间 `[startOffset, endOffset)`。
- **慢消费者零拷贝背压**：每个 `GET` 消费端仅持有一个当前读取游标 `readOffset`，由 `ReadableStream.pull()` 直接从 Ring Buffer 引用分块下发（**无独立消费端缓冲内存膨胀**）。一旦某弱网消费者滞后导致其 `readOffset < ringBuffer.headOffset`（即将被 Ring Buffer 淘汰覆写），立即保护性断开该慢消费者（客户端可用 `?replay=1` 恢复），绝不拖垮 `PUT` 端与其他快消费者。
- **基于 R2 Multipart Upload 的零重复内存落盘**：
  - 由于 R2 不支持原生 `append`，且 Multipart Upload 规定**除最后一块外每片须 `>= 5MB`**，在 `PipeDO` 中记录已刷盘指针 `flushedOffset`。
  - 每当 Ring Buffer 中未落盘数据 `totalWritten - flushedOffset >= 5MB`（如设阈值 5MB–8MB），直接将 Ring Buffer 中对应区间的分块拼成固定长度流，异步调用 `multipartUpload.uploadPart()` 写入 R2，并将 `uploadId` 与已上传 `parts` 元数据持久化至 DO Storage（单 Value 远低于 128KB 限制）。
  - 若写入速率极快使未落盘数据逼近 25MB，对 `PUT` 施加短背压等待 R2 分片完成，防止未落盘数据在 Ring Buffer 中被提前覆盖。
  - 2 小时空闲 Alarm / 手动关闭时：若累计写入 `0` 字节则不生成空文件；若有剩余尾块（R2 允许最后一块或唯一块 `< 5MB`），上传尾块并调用 `complete()` 生成最终对象 `pipe_YYMMDD_HHMM_<sanitizedName>`（无后缀），更新 D1 `pipes.r2_key` 与 `r2_size_bytes`。

#### 5.3.3 Query 参数与 UA 交互优先级矩阵
> **总体规则**：只要 URL 携带任意流控制参数（`raw=1`、`replay=1`、`once=1`、`dump=1`），**或**请求为非浏览器 UA（如 `curl`/`wget`/脚本），**或**带有流式请求头（如 `Accept: application/octet-stream`），均进入**流式消费模式**；仅当浏览器 UA 且无上述流参数时返回交互控制台 HTML。

| 场景 / Query 参数组合 | 是否返回控制台 HTML | 是否下发 30MB 缓冲区历史 | 下发完毕后是否保持长连接 | 备注 |
|---|---|---|---|---|
| 浏览器 UA 访问 `/pipe/:id`（无流参数） | **是** | 否 | - | 展示控制台 UI（控制台内读写通过带流参数的 `fetch` 发起） |
| 非浏览器 UA 或 `?raw=1` | 否 | 否 | **是** | 仅实时订阅（Live Tail），无生产端则挂起等待 |
| `?replay=1`（任意 UA） | 否 | **是** | **是** | 先下发当前缓冲历史，再无缝接续实时新数据 |
| `?once=1` / `?dump=1` / `?replay=1&once=1` | 否 | **是** | **否（立即 EOF）** | 拉取当前缓冲快照后立刻结束响应；若 Pipe 已关闭归档，直接从 R2 回源读取 |

---

## 6. 分阶段交付里程碑与验收标准（Acceptance Criteria）

### Phase 1：基座架构与骨架（本阶段重点落地）
1. **旧代码隔离与工程初始化**：原有代码完整移入 `_legacy/` 并写入 `.gitignore`；新工程 `pnpm` Monorepo/一体工程可本地 `wrangler dev` 与前端热更新联调构建通过，配置指定 shadcn/ui 主题。
2. **D1 核心 Schema 就绪**：完成第 3 章 5 张核心表迁移脚本与索引创建（含 `user_id` 预留字段与 `idx_live_active_file` 部分唯一索引），并通过本地 D1 初始化验证。
3. **鉴权与安全边界闭环**：
   - Admin 可通过密码登录获取 `HttpOnly` 签名 Cookie，登出可清除；`Authorization` / `X-Password` 兼容可用。
   - 未登录访问任何 `/api/admin/*` 接口稳定返回 `401` 且不泄露资源数量、列表或配置数值。
   - 验证 `/f/:id/*` 下存在模拟恶意 HTML/JS 时无法借 Cookie 越权调用 `/api/admin/*` 写接口。
4. **Hono RPC 与接口契约**：前后端通过 `hc<AppType>` 打通系统公开状态查询、登录态校验与健康检查，TypeScript 编译零报错。
5. **响应式 UI 壳与欢迎页骨架**：桌面端呈现 `Sidebar` + `Dialog`，移动端呈现 `Sheet` + `Bottom Sheet`；未登录欢迎页能随模拟匿名开关动态显隐对应入口卡片与登录触发器。
6. **PWA Share Target 骨架**：Workbox Service Worker 成功注册，模拟向 `/api/share_target/` 发送 POST 表单后内容暂存 IndexedDB 并正确重定向至 `/?share=1` 由前端读取。

### Phase 2：文件与文本分享模块（Drop）
1. **分片流式上传与清理**：单文件 > 50MB 按 10MB 分片成功中转写入 R2，Worker 内存无明显堆积；中途取消上传后，D1 脏记录与 R2 未完成分片被清理，Cron 可兜底回收超时分片。
2. **多形态与静态站路由**：支持文本笔记、文件夹递归上传、浏览器端压缩包模式；多文件站点访问 `/f/:id` 自动 `302` 至 `/f/:id/`，相对路径 JS/CSS 加载正常，路径穿越请求（`../`）被拦截返回 `400/403`。
3. **预览、Range 与匿名配额**：浏览器访问 `.md` 自动渲染，`?raw=1` 与 `curl` 返回原文；`Range` 下载返回正确 `206`；并发触发多个匿名大文件上传时，严格在配额上限内预占与扣减，不出现超额漏放，超限或到期自动关闭开关。
4. **管理后台操作**：搜索、排序、R2 实时容量统计、私有/公开切换、批量删除（级联清 R2）与批量 Tarball 流式下载均验收通过。

### Phase 3：HTTP Pipe 模块
1. **流式多播与 Query 矩阵**：单 `PUT` 写入可实时扇出至多个并发 `GET` 消费端；`raw=1`、`replay=1`、`once=1`/`dump=1` 与浏览器/非浏览器 UA 行为完全符合第 5.3.3 节矩阵。
2. **缓冲与落盘稳定性**：持续写入 > 50MB 数据时，缓冲区严格保持最新 30MB 且 DO 不发生 128MB OOM；模拟慢消费者滞后超过 30MB 时被安全断开，不影响生产端与其他快消费者。
3. **R2 持久化与回收**：累计写入分片按 >=5MB 异步落盘，2 小时无连接由 Alarm 收尾生成 `pipe_YYMMDD_HHMM_<sanitizedName>` 并准确计入 R2 容量统计；0 字节空管道关闭不生成空 R2 文件。
4. **控制台与匿名管控**：浏览器控制台支持 Text / Binary(Hex) 切换收发；匿名流量耗尽或超开放时长后自动阻断新建与超额写入。

### Phase 4：实时共享编辑模块（Live）
1. **唯一性与准入**：同一 `FileItem` 仅允许创建 1 个 `active` Live；带密码房间校验正确，Guest 随机昵称可修改，管理员可踢人（`4001` 禁止重连）与手动终止（`4000`）。
2. **三类编辑器协同**：Markdown（Yjs + CM6 光标同步与分栏预览）、Excalidraw（Yjs 画布同步）、draw.io（编辑锁抢占/释放与只读实时预览广播）均可用且协同稳定。
3. **落盘与讨论区**：协作中不写 R2；手动保存及全部断开空闲 30 分钟 Alarm 后文件最新内容写回 R2 并更新 D1 `size_bytes`；讨论区消息在结束时落盘为 `.jsonl` 计入总容量，支持单独删除及级联清理。

### Phase 5：数据迁移与打磨
1. **无损一键迁移**：后台迁移工具可将旧版 `upload_record` 数据（含单/多文件与 `message` 文本）幂等导入新表，旧资源 `/f/:slug` 可正常访问且原 R2 对象无需复制。
2. **全量对账与回归**：执行 R2 全量对账校验无未知孤儿漏计；完成端到端核心链路与异常边界回归测试。
