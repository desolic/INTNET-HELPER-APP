import { defineConfig, devices } from '@playwright/test'

/**
 * Ende-zu-Ende-Tests gegen einen laufenden Server mit gebauter App und Testdaten:
 *   pnpm build && pnpm db:seed -- --reset --live
 *   PUBLIC_URL=http://localhost:3000 WEB_DIST_DIR=../web/dist pnpm --filter @roa/server start
 *   pnpm --filter @roa/web e2e
 * Der Server braucht dafür VAPID-Schlüssel (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, siehe apps/server/.env.example),
 * sonst meldet das Profil Push als nicht eingerichtet und die Push-Tests schlagen fehl.
 * Emulation ersetzt keinen Test auf echten Geräten (Lastenheft, Abnahmekriterien).
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    locale: 'de-DE',
    timezoneId: 'Europe/Berlin',
    serviceWorkers: 'allow',
  },
  projects: [
    // account.spec nur einmal, sonst überschreiten alle Projekte zusammen die Anmeldungen, die der Server zulässt.
    { name: 'iphone', testIgnore: /(push|account)\.spec/, use: { ...devices['iPhone 13'] } },
    { name: 'android', testIgnore: /push\.spec/, use: { ...devices['Pixel 7'] } },
    // Push-Empfang: Im alten Headless-Modus von Chromium sind Mitteilungen immer blockiert (selbst gemessen).
    // Der Kanal „chromium“ startet den neuen Headless-Modus, dort lassen sie sich erlauben.
    { name: 'push', testMatch: /push\.spec/, use: { ...devices['Pixel 7'], channel: 'chromium' } },
  ],
})
