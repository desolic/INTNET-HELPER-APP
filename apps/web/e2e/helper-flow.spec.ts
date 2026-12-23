import { expect, type Page, test } from '@playwright/test'

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/screens/${test.info().project.name}-${name}.png`, fullPage: true })

/** Prüft, dass die Seite nicht breiter als der Bildschirm ist (Befund beim Engelsystem-Test). */
async function expectNoHorizontalScroll(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth)
}

test('Helfer registriert sich, trägt sich ein, sieht QR-Code und Schichten auch offline', async ({
  page,
  context,
  browserName,
}) => {
  const email = `e2e-${test.info().project.name}-${Date.now()}@example.org`

  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Römersee Open Air')
  await expectNoHorizontalScroll(page)
  await shot(page, '01-start')

  await page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('link', { name: 'Helfer' }).click()
  await page.getByRole('link', { name: 'Jetzt als Helfer registrieren' }).click()
  await expect(page.getByRole('heading', { name: 'Als Helfer registrieren' })).toBeVisible()
  await page.getByLabel('Name', { exact: true }).fill('E2E Testhelfer')
  await page.getByLabel('E-Mail-Adresse').fill(email)
  await page.getByLabel('Passwort').fill('e2e-passwort-123')
  await page.getByLabel('Telefonnummer').fill('+49 000 1234567')
  await page.getByLabel('Geburtsjahr').fill('1990')
  await page.getByText('Küche', { exact: true }).click()
  await page.getByRole('checkbox', { name: /Datenschutzhinweise/ }).check()
  await expectNoHorizontalScroll(page)
  await shot(page, '02-registrierung')
  await page.getByRole('button', { name: 'Konto anlegen' }).click()

  await expect(page.getByRole('heading', { name: 'Meine Schichten' })).toBeVisible()
  await page.getByRole('link', { name: 'Zum Schichtplan' }).click()
  await expect(page.getByRole('heading', { name: 'Schichtplan' })).toBeVisible()
  await page.getByLabel('Bereich', { exact: true }).selectOption({ label: 'Küche' })
  await expectNoHorizontalScroll(page)
  await shot(page, '03-schichtplan')
  await page.getByRole('button', { name: 'Eintragen' }).first().click()
  await expect(page.getByText('Du bist eingetragen. Danke!')).toBeVisible()

  await page.getByRole('link', { name: 'Meine Schichten' }).click()
  await expect(page.getByText('Küche').first()).toBeVisible()
  await expect(page.getByText('Treffpunkt')).toBeVisible()
  await expectNoHorizontalScroll(page)
  await shot(page, '04-meine-schichten')

  await page.getByRole('link', { name: 'Mein QR-Code' }).click()
  await expect(page.getByRole('img', { name: 'Mein QR-Code' })).toBeVisible()
  await shot(page, '05-qr')
  // Der QR-Code muss im Offline-Speicher liegen, bevor der Test weiter unten neu lädt.
  await expectInOfflineCache(page, ['me', 'qr'])

  await page.getByRole('link', { name: 'Profil' }).click()
  await expect(page.getByRole('heading', { name: 'Verfügbarkeit' })).toBeVisible()
  await expectNoHorizontalScroll(page)
  await shot(page, '06-profil')

  // Push (LH-F-50): Auf dem iPhone nur in der Web-App vom Home-Bildschirm. Im Test läuft die Seite im Browser-Tab.
  // Headless Chromium meldet Notification.permission immer als „denied“, auch nach grantPermissions (selbst gemessen,
  // während permissions.query „granted“ liefert). Einschalten und Empfang deshalb auf echten Geräten prüfen.
  const pushSection = page.getByTestId('push-section')
  if (browserName === 'webkit') {
    await expect(pushSection.getByText(/nur, wenn die App auf dem Home-Bildschirm liegt/)).toBeVisible()
    // Safari ab iOS 26 zeigt „Teilen“ im Standard-Layout erst hinter „…“. Die Anleitung nennt beide Wege.
    await expect(pushSection.getByText(/auf „…“ und dann auf „Teilen“ tippen/)).toBeVisible()
  } else {
    await expect(pushSection.getByText(/Mitteilungen sind für diese App blockiert/)).toBeVisible()
  }

  // Benachrichtigungen (LH-F-52): Einstellung speichern und Test schicken. Ohne Push kommt der Test per E-Mail.
  const notify = page.getByRole('group', { name: 'Schicht-Infos per E-Mail' })
  await expect(notify.getByRole('radio', { name: /Nur wenn Push nicht ankommt/ })).toBeChecked()
  await notify.getByRole('radio', { name: /Immer, zusätzlich zu Push/ }).check()
  await expect(notify.getByRole('radio', { name: /Immer, zusätzlich zu Push/ })).toBeChecked()
  await expect(notify).toBeEnabled()
  await page.getByRole('button', { name: 'Test-Benachrichtigung senden' }).click()
  await expect(page.getByText(`Test per E-Mail an ${email} verschickt.`)).toBeVisible()
  await page.reload()
  await expect(
    page.getByRole('group', { name: 'Schicht-Infos per E-Mail' }).getByRole('radio', { name: /Immer/ }),
  ).toBeChecked()
  await page.getByRole('heading', { name: 'Benachrichtigungen' }).scrollIntoViewIfNeeded()
  await shot(page, '06b-benachrichtigungen')

  // Offline: App neu laden ohne Netz. App-Hülle aus dem Service Worker, Daten aus IndexedDB.
  // Playwright unterstützt Service Worker nur in Chromium (playwright.dev/docs/service-workers). In WebKit bricht
  // das Neuladen ohne Netz mit einem internen Fehler ab. Offline auf dem iPhone daher auf echten Geräten prüfen.
  if (browserName !== 'chromium') return
  await page.evaluate(() => navigator.serviceWorker.ready)
  await expectInOfflineCache(page, ['me', 'shifts'])
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByText('Offline: Du siehst den zuletzt geladenen Stand.')).toBeVisible()
  await page.getByRole('link', { name: 'Meine Schichten' }).click()
  await expect(page.getByText('Küche').first()).toBeVisible()
  await shot(page, '07-offline-meine-schichten')
  await page.getByRole('link', { name: 'Mein QR-Code' }).click()
  await expect(page.getByRole('img', { name: 'Mein QR-Code' })).toBeVisible()
  await shot(page, '08-offline-qr')

  // Wieder online: Die App lädt von selbst nach, auch wenn sie ohne Netz gestartet ist. Vorher warten, bis alle
  // Versuche aus der Zeit ohne Netz gescheitert sind, sonst käme die Anfrage von einer Wiederholung. Dafür die Seite nur
  // einmal öffnen: Beim Verlassen bricht TanStack Query ab, und „error“ stünde schon vor dem letzten Versuch da.
  await expect.poll(() => page.evaluate(storedStatus, JSON.stringify(['me', 'qr'])), { timeout: 15_000 }).toBe('error')
  const refetched = page.waitForResponse((r) => r.url().endsWith('/api/me/qr') && r.ok())
  await context.setOffline(false)
  await refetched
  await expect(page.getByText('Offline: Du siehst den zuletzt geladenen Stand.')).toBeHidden()

  // Schlechter Empfang: Das Gerät gilt als online, erreicht den Server aber nicht. Nach einem Neustart der App sind
  // Konto und QR-Code trotzdem da, auch wenn die App das Konto vorher vergeblich neu geladen hat (ein Versuch, zwei
  // Wiederholungen).
  await page.reload()
  await expect(page.getByRole('img', { name: 'Mein QR-Code' })).toBeVisible()
  await page.route('**/api/**', (route) => route.abort())
  await page.getByRole('link', { name: 'Profil' }).click()
  // Erst der gescheiterte Stand im Offline-Speicher zeigt, dass er das Konto trotzdem behält.
  await expect.poll(() => page.evaluate(storedStatus, JSON.stringify(['me'])), { timeout: 15_000 }).toBe('error')
  await page.goto('/helfer/qr')
  await expect(page.getByRole('img', { name: 'Mein QR-Code' })).toBeVisible()
})

/**
 * Wartet, bis der Offline-Speicher (IndexedDB, idb-keyval, Schlüssel roa-query-cache) die Abfrage enthält.
 * Die App schreibt ihn verzögert (throttleTime des Persisters, etwa eine Sekunde). Ein Neuladen davor verwirft den
 * letzten Stand.
 */
async function expectInOfflineCache(page: Page, queryKey: string[]) {
  await expect.poll(() => page.evaluate(storedStatus, JSON.stringify(queryKey)), { timeout: 10_000 }).toBeTruthy()
}

/** Zustand der Abfrage im Offline-Speicher (`success`, `error`), null, wenn sie dort fehlt */
async function storedStatus(queryKey: string): Promise<string | null> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('keyval-store')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  try {
    if (!db.objectStoreNames.contains('keyval')) return null
    const value = await new Promise<unknown>((resolve, reject) => {
      const req = db.transaction('keyval').objectStore('keyval').get('roa-query-cache')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    if (typeof value !== 'string') return null
    const cache = JSON.parse(value) as { clientState: { queries: { queryKey: unknown; state: { status: string } }[] } }
    return cache.clientState.queries.find((q) => JSON.stringify(q.queryKey) === queryKey)?.state.status ?? null
  } finally {
    db.close()
  }
}
