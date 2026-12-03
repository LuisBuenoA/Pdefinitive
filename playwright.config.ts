import { defineConfig, devices } from '@playwright/test';

// Corre sobre el build web (`pnpm build` antes): `vite preview` sirve dist/ tal cual se publica.
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: '.arnes/playwright',
  timeout: 180_000,
  expect: { timeout: 10_000 },
  workers: 2,
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    locale: 'es-ES',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'pnpm preview',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
