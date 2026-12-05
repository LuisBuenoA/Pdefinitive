import { availableParallelism, freemem } from 'node:os';
import { defineConfig, devices } from '@playwright/test';

// Workers según la memoria del PC (CA20): uno por cada GB libre al arrancar, sin pasar de los núcleos
// físicos (la mitad de los lógicos). Medido en el PC del mantenedor (16 GB, 8 lógicos): los
// navegadores ocupan 1,3 GB con 2 workers y 2,2 GB con 4; la pasada, 121 s y 103 s.
const workers = Math.max(
  1,
  Math.min(Math.floor(freemem() / 1024 ** 3), Math.floor(availableParallelism() / 2)),
);

// Corre sobre el build web (`pnpm build` antes): `vite preview` sirve dist/ tal cual se publica.
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: '.arnes/playwright',
  timeout: 180_000,
  expect: { timeout: 10_000 },
  workers,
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
