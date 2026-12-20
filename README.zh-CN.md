# cf-drop

[English](README.md) | **简体中文** | [日本語](README.ja.md)

基于 Cloudflare（Workers + Durable Objects + D1 + R2）的**个人私有数据中转与协作平台**：分享文件和笔记、用 HTTP 做实时字节流管道、和别人一起实时编辑 Markdown / 白板 / 流程图。全部跑在边缘，无需自建服务器。

![首页与上传面板](docs/screenshots/zh/dashboard.png)

## 功能与亮点

### Drop · 文件与文本分享
- **多种投递方式**：文本笔记、单文件、多文件、整个文件夹；支持拖拽、全局粘贴、手机 PWA 分享菜单（Share Target）。
- **大文件分片流式上传**：10MB 分片直通 R2，Worker 内存零缓冲；支持中断清理。
- **多文件可作为静态站托管**：`/f/<id>/` 自动识别 `index.html` / `README.md`，否则展示目录索引。
- **浏览器直接预览**：
  - Markdown 渲染（GFM、代码高亮、**Mermaid 图表**）
  - **Excalidraw 白板（`.excalidraw`）与 draw.io（`.drawio`）只读预览**
  - 图片 / 视频 / 音频 / PDF / HTML；页面上都有“查看 / 下载源文件”入口
  - `curl` / `wget` 或 `?raw=1` 始终拿到原始内容
- **HTTP Range 断点续传**，管理员可批量流式打包下载 `.tar`。
- **访问控制**：每条记录可设公开 / 私有；匿名投递由管理员按**额度 + 时间窗**临时开启。
- **安全隔离**：用户上传的 HTML / SVG 以 CSP sandbox 输出，无法借 Cookie 调用管理接口。
- **管理端**：搜索、批量删除、备注、容量统计、R2 对账清理；预览选择会写入 URL，手机上可用返回键回到列表。
- **新建画板 / 在线编辑**（管理员）：首页一键新建 Excalidraw 白板或 draw.io 流程图并进入全屏编辑器；已有的文本、Markdown、`.excalidraw`、`.drawio` 文件可直接点“编辑”修改并保存回原文件。

![文件列表与 Markdown 预览](docs/screenshots/zh/drops.png)

### Live · 实时协作
- **Markdown**：多人实时编辑（Yjs + CodeMirror 6），光标 / 选区同步，分栏实时预览。
- **Excalidraw 白板**：多人实时绘制（Yjs 同步），实时显示他人光标；图片单张不超过 1MB。字体随站点自托管。
- **draw.io**：租约锁（同一时刻一人编辑，其他人只读观看）。
- **讨论区**：房间内聊天，归档为 `.jsonl`。
- **控制**：可设加入密码，管理员可踢人、结束会话；`⌘/Ctrl+S` 或保存按钮回写到原文件。一个文件同时只有一个进行中的 Live。
- **访客也能保存**：访客首次保存时服务端发一个密钥，存在浏览器 sessionStorage，之后可反复覆盖保存；管理员一旦保存或结束房间，密钥全部作废、文件对访客锁定。
- **重命名**：Live 页左上角文件名可点击修改（保持目录与扩展名）；管理员随时可改，匿名上传创建的文件，持有保存密钥的访客在管理员保存前也可改。

![Live Markdown 协作编辑](docs/screenshots/zh/live-markdown.png)

### HTTP Pipe · 流式管道
- `PUT` 写入、`GET` 长连接消费，多个消费者同时订阅；**30MB 环形缓冲**供迟到者回放。
- 可选落盘到 R2；浏览器控制台支持文本 / Hex 视图。

![Pipe 控制台](docs/screenshots/zh/pipe.png)

### 其他
- **中文 / 英文 / 日语界面**：按浏览器语言自动切换，其他语言显示英文；如需固定某种语言，可把 `localStorage['cf-drop-lang']` 设为 `en`、`zh` 或 `ja`。
- **响应式 + PWA**：桌面侧边栏、手机抽屉与底部弹层，明暗主题。
- **双通道鉴权**：网页 Cookie 会话；CLI 用 `Authorization: Bearer` 或 `X-Password`。
- **旧版数据一键迁移**：零拷贝复用原 R2 对象。

## 部署（GitHub Actions）

1. 在 Cloudflare 创建 D1 数据库 `cf-drop`（记录 `database_id`）与 R2 存储桶 `cf-drop`；创建含 Workers / D1 / R2 编辑权限的 API Token，并记录 Account ID。
2. 在 GitHub **Settings → Secrets and variables → Actions** 添加 Secrets：
   - `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`、`D1_DATABASE_ID`
   - `PASSWORD`（可选）：管理员密码；不填则在 Worker 后台 **Variables and Secrets** 中配置。
3. 推送到 `main`，或手动触发 **Deploy to Cloudflare Workers**，即自动完成构建、数据库迁移与部署。

本地开发、测试与代码地图见 [DEVELOPMENT.md](DEVELOPMENT.md)；产品设计见 [docs/PRD.md](docs/PRD.md)。

截图由 `SCREENSHOTS=1 pnpm e2e e2e/screenshots.spec.ts` 或 **README screenshots** 工作流生成。
