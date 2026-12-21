import { expect, test } from '@playwright/test';

// The inline boot guard in web/index.html offers a cache-clearing reload when the app can't start.
test('boot guard offers a reload when the app bundle fails to load', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block' });
  const page = await context.newPage();
  await page.route('**/assets/main-*.js', (route) => route.abort());

  await page.goto('/');
  const guard = page.locator('#cf-drop-boot-guard');
  await expect(guard).toContainText("cf-drop didn't load properly.");

  await page.unroute('**/assets/main-*.js');
  await guard.getByRole('button', { name: 'Clear cache and reload' }).click();
  await expect(page.getByTestId('welcome-login-button')).toBeVisible();
  await expect(guard).toHaveCount(0);

  await context.close();
});
