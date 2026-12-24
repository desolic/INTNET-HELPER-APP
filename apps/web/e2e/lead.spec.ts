import { type APIRequestContext, expect, type Page, request, test } from '@playwright/test'
import { fakeCamera, hold } from './camera'

/**
 * Ansicht der Bereichsleitung mit Check-in per QR-Code (LH-F-80 bis LH-F-82). Braucht Testdaten, in denen das Festival
 * gerade läuft: pnpm db:seed -- --reset --live
 * Statt der Kamera liefert ein Canvas das Bild. So kommen Decoder, Warteschlange und Server zusammen dran, aber nicht
 * die echte Kamera.
 */

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/screens/${test.info().project.name}-${name}.png` })

const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
const password = 'e2e-passwort-123'

const accounts: APIRequestContext[] = []
// Plätze wieder freigeben: Die Schicht hat nur fünf, und der Test soll mehrmals mit denselben Testdaten laufen.
test.afterEach(async () => {
  for (const api of accounts.splice(0)) {
    await api.delete('/api/me', { data: { password } })
    await api.dispose()
  }
})

/** Neues Helferkonto, eingetragen in die Schicht der Hauptbar, die als Nächstes beginnt */
async function registerHelper(name: string) {
  const api = await request.newContext({ baseURL })
  accounts.push(api)
  const email = `e2e-lead-${test.info().project.name}-${Date.now()}-${Math.random()}@example.org`
  const account = { displayName: name, email, password, phone: '+49 000 7654321', birthYear: 1990, tshirtSize: 'M' }
  await call(api, 'POST', '/api/auth/register', { ...account, acceptPrivacy: true })
  const { shifts } = await call(api, 'GET', '/api/shifts')
  const next = shifts.find(
    (s: { areaName: string; startsAt: string; free: number }) =>
      s.areaName === 'Hauptbar' && Date.parse(s.startsAt) > Date.now(),
  )
  expect(next, 'Testdaten mit --live eingespielt?').toBeTruthy()
  // Die nächste Schicht beginnt nach dem Einspielen innerhalb einer Stunde, danach passen die Testdaten nicht mehr.
  const minutes = (Date.parse(next.startsAt) - Date.now()) / 60_000
  expect(minutes, 'Testdaten zu alt? Neu einspielen: pnpm db:seed -- --reset --live').toBeLessThanOrEqual(60)
  await call(api, 'POST', `/api/shifts/${next.id}/signup`)
  const { payload } = await call(api, 'GET', '/api/me/qr')
  return { name, payload: payload as string }
}

async function call(api: APIRequestContext, method: 'GET' | 'POST', url: string, data?: unknown) {
  const res = await api.fetch(url, { method, data: method === 'POST' ? (data ?? {}) : undefined })
  expect(res.ok(), `${method} ${url}: ${res.status()} ${await res.text()}`).toBe(true)
  return res.status() === 204 ? null : res.json()
}

async function login(page: Page, email: string) {
  await page.goto('/anmelden')
  await page.getByLabel('E-Mail-Adresse').fill(email)
  await page.getByLabel('Passwort').fill('testpasswort-123')
  await page.getByRole('button', { name: 'Anmelden' }).click()
  await expect(page.getByRole('heading', { name: 'Meine Schichten' })).toBeVisible()
}

test('Bereichsleitung checkt per QR-Code ein, auch ohne Verbindung', async ({ page, context, browserName }) => {
  const anna = await registerHelper('Anna E2E')
  const ben = await registerHelper('Ben E2E')
  await fakeCamera(page)
  await login(page, 'bl-hauptbar@example.org')

  // Von der Startseite direkt zum Scanner
  await page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('link', { name: 'Start' }).click()
  await page.getByRole('link', { name: 'Übersicht' }).click()
  await expect(page.getByRole('heading', { name: 'Hauptbar' })).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: anna.name })).toContainText('Eingeteilt')
  await expect(page.getByRole('link', { name: 'Helfer', exact: true })).toHaveClass('active')
  await shot(page, 'lead-01-uebersicht')

  await page.getByRole('link', { name: 'QR-Code scannen' }).click()
  const result = page.getByRole('status').filter({ hasText: /./ }).first()
  await expect(result).toContainText('Halte den QR-Code ins Bild')
  await expect(page.locator('video')).toBeVisible()
  // Im Scanner gibt es keine Navigationsleiste, auf die man beim Halten des Handys tippen könnte.
  await expect(page.getByRole('navigation')).toHaveCount(0)

  await hold(page, 'https://example.org/plakat')
  await expect(result).toContainText('Das ist kein QR-Code aus der Helfer-App.')
  await hold(page, anna.payload)
  await expect(result).toContainText(anna.name)
  await expect(result).toContainText(/Eingecheckt um \d\d:\d\d Uhr/)
  await shot(page, 'lead-02-eingecheckt')
  // Der Code bleibt im Bild: Das zählt nicht als zweiter Scan.
  await page.waitForTimeout(2500)
  await expect(result).toContainText('Eingecheckt um')
  await expect(page.getByRole('listitem').filter({ hasText: anna.name })).toContainText('Da seit')

  // Weg und wieder hin: Zweiter Scan ändert nichts.
  await hold(page, null)
  await page.waitForTimeout(2200)
  await hold(page, anna.payload)
  await expect(result).toContainText('Schon da seit')
  // Die Schicht hat noch nicht begonnen: Ein Schichtende gibt es noch nicht.
  await expect(result.getByRole('button')).toHaveText('Zurücknehmen')

  // Verloren gegangene Verbindung: Name und Scan sind trotzdem da.
  await page.route('**/api/lead/**', (route) => route.abort())
  await hold(page, ben.payload)
  await expect(result).toContainText(ben.name)
  await expect(result).toContainText('Wird gesendet, sobald der Server erreichbar ist')
  await expect(page.getByRole('listitem').filter({ hasText: ben.name })).toContainText('Gescannt, wird gesendet')
  await shot(page, 'lead-03-wartet')
  await page.getByRole('link', { name: 'Fertig' }).click()
  await expect(page.getByText('Ein Scan wartet auf Verbindung.')).toBeVisible()

  // Neustart der App ohne Netz: Scan, Übersicht und Decoder sind auf dem Gerät. Service Worker kann Playwright nur in
  // Chromium.
  if (browserName === 'chromium') {
    await page.unroute('**/api/lead/**')
    await context.setOffline(true)
    await page.evaluate(() => navigator.serviceWorker.ready)
    await page.reload()
    await expect(page.getByText('Ein Scan wartet auf Verbindung.')).toBeVisible()
    await expect(page.getByRole('listitem').filter({ hasText: ben.name })).toContainText('Gescannt, wird gesendet')
    await page.getByRole('link', { name: 'QR-Code scannen' }).click()
    await hold(page, anna.payload)
    await expect(result).toContainText(anna.name)
    await page.getByRole('link', { name: 'Fertig' }).click()
    await context.setOffline(false)
  } else await page.unroute('**/api/lead/**')
  await expect(page.getByRole('listitem').filter({ hasText: ben.name })).toContainText('Da seit', { timeout: 20_000 })
  await expect(page.getByText(/auf Verbindung/)).toHaveCount(0)

  // Von Hand zurücknehmen
  const press = async (label: string) => {
    // Ein neuer Knopf nimmt kurz kein Tippen an (SteadyButton.tsx).
    await page.waitForTimeout(700)
    await page.getByRole('button', { name: `${label}: ${ben.name}` }).click()
  }
  await press('Zurücknehmen')
  await expect(page.getByRole('listitem').filter({ hasText: ben.name })).toContainText('Eingeteilt')
  await press('Einchecken')
  await expect(page.getByRole('listitem').filter({ hasText: ben.name })).toContainText('Da seit')

  const { scrollWidth, clientWidth } = await page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement
    return { scrollWidth, clientWidth }
  })
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth)
})
