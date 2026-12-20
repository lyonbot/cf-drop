/**
 * README screenshots, one set per UI language.
 *
 *   SCREENSHOTS=1 pnpm e2e e2e/screenshots.spec.ts
 *
 * writes docs/screenshots/<en|zh|ja>/*.png. Skipped in normal e2e runs.
 * The "README screenshots" GitHub workflow runs this and commits the images.
 */
import http from 'node:http';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const ADMIN_PASSWORD = 'test-admin-password';
const BASE_URL = 'http://127.0.0.1:8787';
const OUT_DIR = path.resolve(import.meta.dirname, '../docs/screenshots');

const SAMPLES = {
  en: {
    locale: 'en-US',
    noteName: 'trip-notes.md',
    note: `# Weekend trip notes

- [x] Book the train
- [ ] Pack the camera

\`\`\`mermaid
flowchart LR
  Home --> Station --> Hotel
\`\`\`

| Day | Plan |
| --- | --- |
| Sat | Old town walk |
| Sun | Lake and museum |
`,
    pipeText: 'build #42 started\ncompiling 128 modules...\ntests passed (64/64)\ndeploy finished in 18s\n',
  },
  zh: {
    locale: 'zh-CN',
    noteName: '周末出行笔记.md',
    note: `# 周末出行笔记

- [x] 订好火车票
- [ ] 带上相机

\`\`\`mermaid
flowchart LR
  家 --> 车站 --> 酒店
\`\`\`

| 日期 | 安排 |
| --- | --- |
| 周六 | 老城区散步 |
| 周日 | 湖边和博物馆 |
`,
    pipeText: 'build #42 开始\n正在编译 128 个模块...\n测试通过 (64/64)\n部署完成，用时 18s\n',
  },
  ja: {
    locale: 'ja-JP',
    noteName: '週末旅行メモ.md',
    note: `# 週末旅行メモ

- [x] 電車を予約する
- [ ] カメラを持っていく

\`\`\`mermaid
flowchart LR
  自宅 --> 駅 --> ホテル
\`\`\`

| 日 | 予定 |
| --- | --- |
| 土 | 旧市街を散歩 |
| 日 | 湖と美術館 |
`,
    pipeText: 'build #42 開始\n128 モジュールをコンパイル中...\nテスト成功 (64/64)\nデプロイ完了（18 秒）\n',
  },
} as const;

function putPipe(pipeId: string, body: string) {
  const buf = Buffer.from(body);
  return new Promise<number>((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: 8787,
        path: `/pipe/${encodeURIComponent(pipeId)}`,
        method: 'PUT',
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Length': String(buf.byteLength),
          'X-Password': ADMIN_PASSWORD,
        },
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      }
    );
    req.on('error', reject);
    req.end(buf);
  });
}

async function settle(page: Page) {
  // Hide toasts so they don't cover the shot, then let fonts, previews and Mermaid finish.
  await page.addStyleTag({ content: '[data-sonner-toaster]{display:none !important}' });
  // Bounded: Live and Pipe pages keep a socket / stream open, so the network never goes idle.
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
  await page.waitForTimeout(1500);
}

test.describe('README screenshots', () => {
  test.skip(!process.env.SCREENSHOTS, 'set SCREENSHOTS=1 to capture README screenshots');
  test.setTimeout(180_000);

  for (const [lang, sample] of Object.entries(SAMPLES)) {
    test(`capture ${lang}`, async ({ browser, request }) => {
      const shot = (page: Page, name: string) =>
        page.screenshot({ path: path.join(OUT_DIR, lang, `${name}.png`) });

      const up = await (
        await request.post(`${BASE_URL}/api/upload/text`, {
          headers: { 'X-Password': ADMIN_PASSWORD },
          data: { filename: sample.noteName, text: sample.note, isPublic: true },
        })
      ).json();
      expect(up.slug).toBeTruthy();

      const pipeId = `demo-${lang}-${Date.now()}`;
      const created = await request.post(`${BASE_URL}/api/pipes`, {
        headers: { 'X-Password': ADMIN_PASSWORD },
        data: { id: pipeId },
      });
      expect(created.status()).toBe(200);
      expect(await putPipe(pipeId, sample.pipeText)).toBe(200);

      const context = await browser.newContext({
        locale: sample.locale,
        colorScheme: 'light',
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 2,
      });
      const page = await context.newPage();

      await page.goto(BASE_URL);
      await page.getByTestId('welcome-login-button').click();
      await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
      await page.getByTestId('login-submit-button').click();
      await expect(page.getByTestId('admin-dashboard')).toBeVisible();
      await settle(page);
      await shot(page, 'dashboard');

      await page.goto(`${BASE_URL}/admin/drops`);
      await page.getByText(sample.noteName).first().click();
      await settle(page);
      await shot(page, 'drops');

      await page.locator('[data-testid^="edit-file-"]').click();
      await expect(page).toHaveURL(/\/live\/[^/]+$/);
      await expect(page.locator('[data-testid="md-editor-pane"] .cm-content')).toBeVisible({
        timeout: 20_000,
      });
      await settle(page);
      await shot(page, 'live-markdown');

      await page.goto(`${BASE_URL}/pipe/${encodeURIComponent(pipeId)}`);
      await settle(page);
      await shot(page, 'pipe');

      await context.close();
    });
  }
});
