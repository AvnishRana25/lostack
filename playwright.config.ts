import { defineConfig, devices } from '@playwright/test'

/** Runs against the production build on its own port, so it is quick and never collides with `pnpm dev`. */
const URL = 'http://localhost:3101'

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  workers: 3,
  timeout: 30_000,
  use: { baseURL: URL, channel: 'chrome', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'phone', use: { ...devices['Pixel 7'], channel: 'chrome' } },
  ],
  webServer: { command: 'pnpm exec next start -p 3101', url: URL, env: { APP_URL: URL, LOSTACK_NO_LIMITS: '1' }, reuseExistingServer: false },
})
