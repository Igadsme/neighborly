import { defineConfig, devices } from '@playwright/test'

/**
 * The signed-in browser journey, against a running API and database.
 *
 * It is separate from `playwright.config.ts` because that suite stubs the API
 * and starts its own dev server. This one needs both servers already up; the
 * "Two-user browser journey" CI job shows how to start them.
 */
export default defineConfig({
  testDir: './tests/e2e',
  testIgnore: ['**/._*'],
  outputDir: 'test-results/e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  forbidOnly: !!process.env.CI,
  // No retries: a journey that only passes the second time is a defect.
  retries: 0,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report-e2e', open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
})
