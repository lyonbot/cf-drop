# cf-drop

基于 Cloudflare Workers（D1 + R2 + Durable Objects）的轻量文件/文本中转与分享工具。

## 本地开发

```bash
pnpm install
pnpm db:migrate:local
pnpm dev
```

本地管理密码可在 `.dev.vars` 中配置 `PASSWORD=your-password`。

## GitHub Actions 自动部署

1. 在 Cloudflare 提前创建资源：
   - D1 数据库：`cf-drop`（记录 `database_id`）
   - R2 存储桶：`cf-drop`
   - 在 **My Profile → API Tokens** 创建一个包含 Workers / D1 / R2 编辑权限的 API Token，并记录 **Account ID**。

2. 在 GitHub 仓库的 **Settings → Secrets and variables → Actions** 中添加 Secrets：
   - `CLOUDFLARE_API_TOKEN`：Cloudflare API Token
   - `CLOUDFLARE_ACCOUNT_ID`：Cloudflare Account ID
   - `D1_DATABASE_ID`：D1 数据库的 `database_id`
   - `PASSWORD`（可选）：管理员密码；若不填，请在 Cloudflare Worker 后台的 **Variables and Secrets** 中自行配置。

3. 推送到 `main` 分支，或在 GitHub **Actions** 页面手动触发 **Deploy to Cloudflare Workers** 即可自动完成构建、数据库迁移与部署。
