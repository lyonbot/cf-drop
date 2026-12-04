import { expect, test } from '@playwright/test';

const ADMIN_PASSWORD = 'test-admin-password';
const BASE_URL = 'http://127.0.0.1:8787';

test('dashboard "新建画板" opens a full-screen Excalidraw / draw.io Live editor', async ({
  page,
}) => {
  await page.goto(BASE_URL);
  await page.getByTestId('welcome-login-button').click();
  await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
  await page.getByTestId('login-submit-button').click();
  await expect(page.getByTestId('admin-dashboard')).toBeVisible();

  await page.getByTestId('new-board-excalidraw').click();
  await expect(page).toHaveURL(/\/live\/[^/]+$/);
  await expect(page.getByTestId('excalidraw-container')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('live-ws-status')).toHaveAttribute('data-status', 'connected');

  await page.goto(BASE_URL);
  await page.getByTestId('new-board-drawio').click();
  await expect(page).toHaveURL(/\/live\/[^/]+$/);
  await expect(page.locator('iframe[src*="diagrams.net"]')).toBeVisible({ timeout: 20_000 });
});
