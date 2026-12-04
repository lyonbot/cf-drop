import { expect, test } from '@playwright/test';

const ADMIN_PASSWORD = 'test-admin-password';
const BASE_URL = 'http://127.0.0.1:8787';

test('admin can edit an existing text file in place and the saved content lands in R2', async ({
  page,
  request,
}) => {
  const name = `edit-${Date.now()}.txt`;
  const up = await (
    await request.post(`${BASE_URL}/api/upload/text`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
      data: { filename: name, text: 'hello', isPublic: true },
    })
  ).json();

  await page.goto(BASE_URL);
  await page.getByTestId('welcome-login-button').click();
  await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
  await page.getByTestId('login-submit-button').click();
  await expect(page.getByTestId('admin-dashboard')).toBeVisible();

  await page.goto(`${BASE_URL}/admin/drops`);
  await page.getByText(name).first().click();
  await page.locator('[data-testid^="edit-file-"]').click();
  await expect(page).toHaveURL(/\/live\/[^/]+$/);

  const editor = page.locator('[data-testid="md-editor-pane"] .cm-content');
  await expect(editor).toBeVisible({ timeout: 20_000 });
  await expect(editor).toContainText('hello');
  await editor.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(' world');
  await page.getByTestId('live-save-button').click();
  await expect(page.getByTestId('live-save-status')).toContainText('已保存');

  const saved = await request.get(`${BASE_URL}/f/${up.slug}?raw=1`);
  expect(await saved.text()).toBe('hello world');
});
