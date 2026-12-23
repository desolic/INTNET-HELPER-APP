import { expect, type Page, test } from '@playwright/test'

/**
 * Kontowechsel, beendete Sitzung, Statusmeldung zu Push (LH-F-50) und Installationshinweis über mehrere Seiten und Tabs.
 *
 * Wie in session.spec.ts mit Konten aus den Testdaten des Seeds. Der Server begrenzt auch die Anmeldungen je
 * IP-Adresse (10 pro Minute). Damit alle Projekte zusammen darunter bleiben, läuft diese Datei nur im Projekt „android“.
 */

/** Passwort der Testkonten, wie es der Seed setzt (apps/server/src/db/seed.ts). */
const PASSWORD = process.env.SEED_PASSWORD ?? 'testpasswort-123'

const LOGIN_REQUIRED = 'Für den Helferbereich brauchst du ein Konto.'

async function login(page: Page, email: string, next: string) {
  await page.goto(`/anmelden?next=${encodeURIComponent(next)}`)
  await signIn(page, email, next)
}

/** Meldet auf der schon geöffneten Anmeldeseite an. */
async function signIn(page: Page, email: string, next: string) {
  await page.getByLabel('E-Mail-Adresse').fill(email)
  await page.getByLabel('Passwort').fill(PASSWORD)
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click()
  await expect(page).toHaveURL(next)
}

/** Inhalt des Offline-Speichers (IndexedDB, idb-keyval) je Abfrage, z. B. { 'me/qr': '…' }. Leer, wenn er fehlt. */
function offlineCache(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('keyval-store')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    try {
      const value = await new Promise<unknown>((resolve, reject) => {
        const req = db.transaction('keyval').objectStore('keyval').get('roa-query-cache')
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      if (typeof value !== 'string') return {}
      const cache = JSON.parse(value) as {
        clientState: { queries: { queryKey: string[]; state: { data: unknown } }[] }
      }
      return Object.fromEntries(cache.clientState.queries.map((q) => [q.queryKey.join('/'), q.state.data]))
    } finally {
      db.close()
    }
  })
}

/** Meldet der Seite, dass sie in den Hintergrund geht. Playwright lässt alle Tabs als sichtbar gelten. */
function sendToBackground(page: Page) {
  return page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
    Reflect.deleteProperty(document, 'visibilityState')
  })
}

test('Kontowechsel: Weder ein zweiter Tab noch der Offline-Speicher behält Daten des bisherigen Kontos', async ({
  page,
  context,
}) => {
  await login(page, 'helfer111@example.org', '/helfer/qr')
  await expect(page.getByRole('img', { name: 'Mein QR-Code' })).toBeVisible()
  const firstCode = ((await (await page.request.get('/api/me/qr')).json()) as { payload: string }).payload
  await expect.poll(async () => (await offlineCache(page))['me/qr']).toBe(firstCode)
  const second = await context.newPage()
  await second.goto('/helfer/qr')
  await expect(second.getByRole('img', { name: 'Mein QR-Code' })).toBeVisible()

  // Abmelden mit langsamer Antwort: In der Zeit ruht der Offline-Speicher und schreibt die erste Änderung danach sofort.
  await page.getByRole('link', { name: 'Profil' }).click()
  await page.route('**/api/auth/logout', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2500))
    await route.continue()
  })
  await page.getByRole('button', { name: 'Abmelden', exact: true }).click()
  await expect(page).toHaveURL('/')

  // Wer jetzt neu lädt, bekommt den gespeicherten Stand. Er darf zu keinem Zeitpunkt das bisherige Konto enthalten.
  for (let i = 0; i < 12; i++) {
    const cache = await offlineCache(page)
    expect(cache.me ?? null).toBeNull()
    expect(Object.keys(cache)).not.toContain('me/qr')
    await page.waitForTimeout(100)
  }

  // Der zweite Tab zeigt die Anmeldung und schreibt nichts Altes zurück.
  await expect(second.getByText(LOGIN_REQUIRED)).toBeVisible()
  await expect(second.getByRole('img', { name: 'Mein QR-Code' })).toBeHidden()
  await sendToBackground(second)
  await second.waitForTimeout(200)
  const afterLogout = await offlineCache(second)
  expect(afterLogout.me ?? null).toBeNull()
  expect(Object.keys(afterLogout)).not.toContain('me/qr')

  // Anmelden mit einem anderen Konto: Der zweite Tab übernimmt es und zeigt dessen QR-Code.
  await login(page, 'helfer112@example.org', '/helfer')
  await expect(second.getByRole('img', { name: 'Mein QR-Code' })).toBeVisible()
  const secondCode = ((await (await page.request.get('/api/me/qr')).json()) as { payload: string }).payload
  expect(secondCode).not.toBe(firstCode)
  await sendToBackground(second)
  await expect.poll(async () => (await offlineCache(second))['me/qr']).toBe(secondCode)
  expect((await offlineCache(second)).me).toMatchObject({ email: 'helfer112@example.org' })
})

test('Installation nach der Anmeldung anbieten, Push-Status auf jeder Seite melden, nach dem Ende der Sitzung auf dem Server die Anmeldung zeigen', async ({
  page,
}) => {
  // Chrome bietet die Installation oft schon vor der Anmeldung an und danach nicht noch einmal. Hier nachgestellt.
  await page.goto('/anmelden?next=%2Fhelfer')
  await expect(page.getByLabel('Passwort')).toBeVisible()
  await page.evaluate(() => {
    window.dispatchEvent(Object.assign(new Event('beforeinstallprompt'), { prompt: async () => undefined }))
  })
  await signIn(page, 'helfer113@example.org', '/helfer')
  await expect(page.getByRole('button', { name: 'Installieren' })).toBeVisible()
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))

  // Mit gespeicherter Gerätekennung war Push hier schon einmal eingeschaltet. Dann meldet die App bei jedem Start
  // genau einmal, ob das Abo noch besteht: im Helferbereich und auf der Startseite, mit der die installierte App startet.
  await page.evaluate(() => localStorage.setItem('roa.installationId', crypto.randomUUID()))
  const reports: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/push/state')) reports.push(new URL(page.url()).pathname)
  })
  for (const start of ['/helfer', '/']) {
    await page.goto(start)
    await expect.poll(() => reports).toContain(start)
    await page.waitForLoadState('networkidle')
    expect(reports.splice(0)).toEqual([start])
  }

  // Das Testkonto ist im Seed schon für Schichten eingeteilt.
  await expect(page.getByRole('heading', { name: 'Deine nächste Schicht' })).toBeVisible()
  await page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('link', { name: 'Helfer' }).click()
  await page.getByRole('link', { name: 'Schichtplan' }).click()
  await expect(page.getByRole('button', { name: 'Eintragen', exact: true }).first()).toBeVisible()

  // Die Sitzung endet, ohne dass die App davon weiß, wie nach einem Passwortwechsel auf einem anderen Gerät.
  expect((await page.request.post('/api/auth/logout')).status()).toBe(204)
  await page.getByRole('button', { name: 'Eintragen', exact: true }).first().click()
  await expect(page.getByText(LOGIN_REQUIRED)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Anmelden', exact: true })).toBeVisible()

  await page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('link', { name: 'Start' }).click()
  await expect(page.getByRole('heading', { name: 'Mithelfen?' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Deine nächste Schicht' })).toBeHidden()
  await expect.poll(async () => (await offlineCache(page)).me).toBeNull()
  expect(Object.keys(await offlineCache(page)).filter((key) => key.startsWith('me/') || key === 'shifts')).toEqual([])
})
