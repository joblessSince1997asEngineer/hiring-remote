import { defineConfig } from '@playwright/test'

const databaseUrl = process.env.E2E_DATABASE_URL
if (!databaseUrl) {
  throw new Error('Set E2E_DATABASE_URL to a dedicated test database before running Playwright tests.')
}

if (process.env.DATABASE_URL && databaseUrl === process.env.DATABASE_URL) {
  throw new Error('E2E_DATABASE_URL must not point to the default DATABASE_URL.')
}

const port = Number(process.env.E2E_PORT || 3107)
const baseURL = `http://127.0.0.1:${port}`
const sessionSecret = 'playwright-only-session-secret'

process.env.SESSION_SECRET = sessionSecret

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npm run dev -- --hostname 127.0.0.1 --port ${port}`,
    url: `${baseURL}/api/health`,
    timeout: 120_000,
    reuseExistingServer: false,
    env: {
      DATABASE_URL: databaseUrl,
      SESSION_SECRET: sessionSecret,
      NEXT_PUBLIC_APP_URL: baseURL,
      NEXT_PUBLIC_SUPABASE_URL: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
      DISABLE_EMAIL_DELIVERY: 'true',
      RESEND_API_KEY: 're_test_disabled',
    },
  },
})
