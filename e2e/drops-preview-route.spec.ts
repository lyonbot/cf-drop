import { expect, test } from '@playwright/test';

const ADMIN_PASSWORD = 'test-admin-password';
const BASE_URL = 'http://127.0.0.1:8787';

test.describe('Drops preview routing', () => {
  test('mobile: opening a preview pushes a route and Back returns to the list', async ({
    browser,
    request,
  }) => {
    const name = `route-${Date.now()}.txt`;
    await request.post(`${BASE_URL}/api/upload/text`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
      data: { filename: name, text: 'hello route', isPublic: true },
    });

    // The welcome login button is hidden at phone width; log in on desktop, then shrink.
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.goto(BASE_URL);
    await page.getByTestId('welcome-login-button').click();
    await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
    await page.getByTestId('login-submit-button').click();
    await expect(page.getByTestId('admin-dashboard')).toBeVisible();

    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(`${BASE_URL}/admin/drops`);
    const listItem = page.getByText(name).first();
    await expect(listItem).toBeVisible();
    await listItem.click();

    await expect(page).toHaveURL(/\/admin\/drops\/[^/]+\/[^/]+$/);
    await expect(page.getByText('hello route').first()).toBeVisible();
    await expect(page.getByPlaceholder(/搜索文件/)).toBeHidden();

    await page.goBack();
    await expect(page).toHaveURL(/\/admin\/drops$/);
    await expect(page.getByPlaceholder(/搜索文件/)).toBeVisible();
    await ctx.close();
  });

  test('desktop: selecting a record updates the URL and a deep link restores it', async ({
    browser,
    request,
  }) => {
    const name = `deep-${Date.now()}.txt`;
    await request.post(`${BASE_URL}/api/upload/text`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
      data: { filename: name, text: 'deep link body', isPublic: true },
    });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.goto(BASE_URL);
    await page.getByTestId('welcome-login-button').click();
    await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
    await page.getByTestId('login-submit-button').click();
    await expect(page.getByTestId('admin-dashboard')).toBeVisible();

    await page.goto(`${BASE_URL}/admin/drops`);
    await page.getByText(name).first().click();
    await expect(page).toHaveURL(/\/admin\/drops\/[^/]+\/[^/]+$/);
    const url = page.url();

    await page.goto(`${BASE_URL}/admin/drops`);
    await page.goto(url);
    await expect(page.getByText('deep link body').first()).toBeVisible();
    await ctx.close();
  });
});
