import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:8787',
    // The older specs select elements by their Chinese labels. The UI language follows the
    // browser, so pin these runs to Chinese; i18n.spec.ts and screenshots.spec.ts set their own.
    locale: 'zh-CN',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'pnpm db:migrate:local && pnpm exec wrangler dev --port 8787 --ip 127.0.0.1',
    url: 'http://127.0.0.1:8787/api/health',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
