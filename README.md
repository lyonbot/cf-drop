# cf-drop

基于 Cloudflare（Workers + Durable Objects + D1 + R2）的**个人私有数据中转与协作平台**：分享文件和笔记、用 HTTP 做实时字节流管道、和别人一起实时编辑 Markdown / 白板 / 流程图。全部跑在边缘，无需自建服务器。

## 功能与亮点

### Drop · 文件与文本分享
- **多种投递方式**：文本笔记、单文件、多文件、整个文件夹；支持拖拽、全局粘贴、手机 PWA 分享菜单（Share Target）。
- **大文件分片流式上传**：10MB 分片直通 R2，Worker 内存零缓冲；支持中断清理。
- **多文件可作为静态站托管**：`/f/<id>/` 自动识别 `index.html` / `README.md`，否则展示目录索引。
- **浏览器直接预览**：
  - Markdown 渲染（GFM、代码高亮、**Mermaid 图表**）
  - **tldraw 白板（`.tldr`）与 draw.io（`.drawio`）只读预览**
  - 图片 / 视频 / 音频 / PDF / HTML；页面上都有“查看 / 下载源文件”入口
  - `curl` / `wget` 或 `?raw=1` 始终拿到原始内容
- **HTTP Range 断点续传**，管理员可批量流式打包下载 `.tar`。
- **访问控制**：每条记录可设公开 / 私有；匿名投递由管理员按**额度 + 时间窗**临时开启。
- **安全隔离**：用户上传的 HTML / SVG 以 CSP sandbox 输出，无法借 Cookie 调用管理接口。
- **管理端**：搜索、批量删除、备注、容量统计、R2 对账清理；预览选择会写入 URL，手机上可用返回键回到列表。

### Live · 实时协作
- **Markdown**：多人实时编辑（Yjs + CodeMirror 6），光标 / 选区同步，分栏实时预览。
- **tldraw 白板**：基于 `@tldraw/sync` 的多人实时绘制，支持图片上传。
- **draw.io**：租约锁（同一时刻一人编辑，其他人只读观看）。
- **讨论区**：房间内聊天，归档为 `.jsonl`。
- **控制**：可设加入密码，管理员可踢人、结束会话；手动保存回写到原文件。一个文件同时只有一个进行中的 Live。

### HTTP Pipe · 流式管道
- `PUT` 写入、`GET` 长连接消费，多个消费者同时订阅；**30MB 环形缓冲**供迟到者回放。
- 可选落盘到 R2；浏览器控制台支持文本 / Hex 视图。

### 其他
- **响应式 + PWA**：桌面侧边栏、手机抽屉与底部弹层，明暗主题。
- **双通道鉴权**：网页 Cookie 会话；CLI 用 `Authorization: Bearer` 或 `X-Password`。
- **旧版数据一键迁移**：零拷贝复用原 R2 对象。

## 部署（GitHub Actions）

1. 在 Cloudflare 创建 D1 数据库 `cf-drop`（记录 `database_id`）与 R2 存储桶 `cf-drop`；创建含 Workers / D1 / R2 编辑权限的 API Token，并记录 Account ID。
2. 在 GitHub **Settings → Secrets and variables → Actions** 添加 Secrets：
   - `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`、`D1_DATABASE_ID`
   - `PASSWORD`（可选）：管理员密码；不填则在 Worker 后台 **Variables and Secrets** 中配置。
   - `TLDRAW_LICENSE_KEY`（**使用白板必填**）：tldraw 在非 localhost 的 https 站点没有 license key 时，编辑器显示约 5 秒后会整块变空白。个人 / 非商用可在 [tldraw.dev](https://tldraw.dev/pricing) 申请免费 hobby key。
3. 推送到 `main`，或手动触发 **Deploy to Cloudflare Workers**，即自动完成构建、数据库迁移与部署。

本地开发、测试与代码地图见 [DEVELOPMENT.md](DEVELOPMENT.md)；产品设计见 [docs/PRD.md](docs/PRD.md)。
