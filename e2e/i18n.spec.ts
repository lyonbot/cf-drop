import { expect, test } from '@playwright/test';

const ADMIN_PASSWORD = 'test-admin-password';
const BASE_URL = 'http://127.0.0.1:8787';

const CASES = [
  { locale: 'en-US', htmlLang: 'en', loginTitle: 'Admin sign-in', copySource: 'Copy source' },
  { locale: 'zh-CN', htmlLang: 'zh-CN', loginTitle: '管理员登录', copySource: '复制原文' },
  { locale: 'ja-JP', htmlLang: 'ja', loginTitle: '管理者ログイン', copySource: '原文をコピー' },
  // Unsupported browser languages fall back to English.
  { locale: 'fr-FR', htmlLang: 'en', loginTitle: 'Admin sign-in', copySource: 'Copy source' },
] as const;

for (const c of CASES) {
  test(`UI follows the browser language: ${c.locale}`, async ({ browser, request }) => {
    const context = await browser.newContext({ locale: c.locale });
    const page = await context.newPage();

    await page.goto(BASE_URL);
    await expect(page.locator('html')).toHaveAttribute('lang', c.htmlLang);
    await page.getByTestId('welcome-login-button').click();
    await expect(page.getByRole('dialog')).toContainText(c.loginTitle);

    const up = await (
      await request.post(`${BASE_URL}/api/upload/text`, {
        headers: { 'X-Password': ADMIN_PASSWORD },
        data: { filename: `i18n-${Date.now()}.md`, text: '# Hello', isPublic: true },
      })
    ).json();
    await page.goto(`${BASE_URL}/f/${up.slug}`);
    await expect(page.locator('html')).toHaveAttribute('lang', c.htmlLang);
    await expect(page.locator('#copy-raw-btn')).toHaveText(c.copySource);

    await context.close();
  });
}

test('localStorage cf-drop-lang overrides the browser language', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'en-US' });
  await context.addInitScript(() => localStorage.setItem('cf-drop-lang', 'ja'));
  const page = await context.newPage();
  await page.goto(BASE_URL);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await context.close();
});
