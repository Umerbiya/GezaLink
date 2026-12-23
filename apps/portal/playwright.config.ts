import { defineConfig, devices } from '@playwright/test';

// End-to-end tests for the PUBLIC web app. See e2e/README.md.
const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseURL).hostname);
if (!local && process.env.E2E_ALLOW_REMOTE !== '1') {
  throw new Error(`Refusing to run E2E against ${baseURL}: some tests write data. Use a local or staging target (staging: E2E_ALLOW_REMOTE=1).`);
}

export default defineConfig({
  testDir: './e2e',
  // One worker: /api/auth/get-session is limited to 30 requests a minute per IP.
  workers: 1,
  timeout: 45_000,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    channel: process.env.E2E_CHANNEL ?? 'chrome',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chrome', use: { ...devices['Desktop Chrome'], channel: process.env.E2E_CHANNEL ?? 'chrome' } }],
});
