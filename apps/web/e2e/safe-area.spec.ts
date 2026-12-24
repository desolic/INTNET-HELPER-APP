import { expect, type Page, test } from '@playwright/test'
import { fakeCamera, hold } from './camera'

/**
 * Notch, Dynamic Island, Kamera-Aussparungen, Home-Indikator und Gestenleiste: Die App nutzt viewport-fit=cover und
 * env(safe-area-inset-*). Der Test simuliert solche Abstände über das DevTools-Protokoll von Chromium
 * (Emulation.setSafeAreaInsetsOverride) und prüft, dass kein Bedienelement in diesen Bereichen liegt.
 * Die Zahlen sind Beispielwerte in CSS-Pixeln, keine Herstellerangaben. Echte Geräte bleiben trotzdem nötig.
 */
type Insets = { top: number; right: number; bottom: number; left: number }
const scenarios: { name: string; width: number; height: number; insets: Insets }[] = [
  { name: 'hochformat-notch', width: 390, height: 844, insets: { top: 47, right: 0, bottom: 34, left: 0 } },
  { name: 'hochformat-dynamic-island', width: 393, height: 852, insets: { top: 59, right: 0, bottom: 34, left: 0 } },
  { name: 'querformat-notch-links', width: 844, height: 390, insets: { top: 0, right: 47, bottom: 21, left: 47 } },
  { name: 'android-kameraloch', width: 412, height: 915, insets: { top: 32, right: 0, bottom: 24, left: 0 } },
]

async function setInsets(page: Page, i: Insets) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride', {
    insets: {
      top: i.top,
      topMax: i.top,
      right: i.right,
      rightMax: i.right,
      bottom: i.bottom,
      bottomMax: i.bottom,
      left: i.left,
      leftMax: i.left,
    },
  })
}

/** Sammelt alle sichtbaren Bedienelemente mit ihrer Lage. */
function controls(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('a, button, input, select, textarea, [role="button"]')]
      // Der Sprunglink liegt ohne Fokus absichtlich außerhalb; mit Fokus prüft ihn der Test unten eigens.
      .filter((el) => !el.classList.contains('skip-link'))
      .filter((el) => {
        const r = el.getBoundingClientRect()
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'
      })
      .map((el) => {
        const r = el.getBoundingClientRect()
        const label = (el.getAttribute('aria-label') ?? el.textContent ?? el.tagName).trim().slice(0, 40)
        return {
          label,
          left: r.left,
          right: r.right,
          top: r.top,
          bottom: r.bottom,
          fixed: !!el.closest('.app-top, .bottom-nav, .scanner-bar, .scanner-camera'),
        }
      }),
  )
}

async function expectClear(page: Page, path: string, s: (typeof scenarios)[number]) {
  const tol = 0.5
  for (const c of await controls(page)) {
    expect(c.left, `${path} „${c.label}“ links frei`).toBeGreaterThanOrEqual(s.insets.left - tol)
    expect(c.right, `${path} „${c.label}“ rechts frei`).toBeLessThanOrEqual(s.width - s.insets.right + tol)
    // Senkrecht zählen nur die festen Leisten; der übrige Inhalt scrollt unter ihnen durch.
    if (c.fixed) {
      expect(c.top, `${path} „${c.label}“ oben frei`).toBeGreaterThanOrEqual(s.insets.top - tol)
      expect(c.bottom, `${path} „${c.label}“ unten frei`).toBeLessThanOrEqual(s.height - s.insets.bottom + tol)
    }
  }
}

for (const s of scenarios) {
  test(`Safe Area ${s.name}: nichts Bedienbares unter Notch, Kamera oder Gestenleiste`, async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'Die Simulation der Abstände gibt es nur im DevTools-Protokoll von Chromium.')
    await page.setViewportSize({ width: s.width, height: s.height })
    await setInsets(page, s.insets)

    for (const path of ['/', '/helfer/schichten']) {
      await page.goto(path)
      await expect(page.locator('.app-header')).toBeVisible()
      await page.waitForLoadState('networkidle')

      const header = await page.locator('.app-header').boundingBox()
      expect(header?.y ?? 0, 'Kopfzeile beginnt unter der Aussparung').toBeGreaterThanOrEqual(s.insets.top)

      await expectClear(page, path, s)

      if (path === '/') {
        await page.keyboard.press('Tab')
        const skip = await page.locator('.skip-link').boundingBox()
        expect(skip?.x ?? -1, 'Sprunglink mit Fokus links frei').toBeGreaterThanOrEqual(s.insets.left)
        expect(skip?.y ?? -1, 'Sprunglink mit Fokus oben frei').toBeGreaterThanOrEqual(s.insets.top)
      }

      const { scrollWidth, clientWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }))
      expect(scrollWidth, `${path} ohne seitliches Scrollen`).toBeLessThanOrEqual(clientWidth)
    }
    await page.screenshot({ path: `test-results/screens/safe-area-${s.name}.png` })
  })
}

test('Safe Area im Scanner der Bereichsleitung, der ohne Kopfzeile und Navigation auskommt', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Die Simulation der Abstände gibt es nur im DevTools-Protokoll von Chromium.')
  // Mit Bild und Ergebnis: Dann liegen auch die Knöpfe „Kamera neu starten“ und „Zurücknehmen“ über der Kamera.
  await fakeCamera(page)
  const [startsAt, endsAt] = [-1, 1].map((hours) => new Date(Date.now() + hours * 3_600_000).toISOString())
  const displayName = 'Testhelfer mit einem ziemlich langen Namen'
  const times = { startsAt, endsAt, checkedInAt: startsAt, checkedOutAt: null }
  const json = { action: 'check_in', assignment: { id: 'x', displayName, title: null, ...times } }
  await page.route('**/api/lead/scan', (route) => route.fulfill({ json }))
  await page.goto('/anmelden')
  await page.getByLabel('E-Mail-Adresse').fill('bl-hauptbar@example.org')
  await page.getByLabel('Passwort').fill('testpasswort-123')
  await page.getByRole('button', { name: 'Anmelden' }).click()
  await page.getByRole('link', { name: 'Bereichsleitung' }).click()
  await page.getByRole('link', { name: 'QR-Code scannen' }).click()
  await expect(page.getByRole('button', { name: 'Kamera neu starten' })).toBeVisible()
  await expect(page.getByText(/^Stand /)).toBeVisible()
  await hold(page, `ROA1:${'testhelfer'.padEnd(24, '0')}`)
  const undo = page.locator('.scanner-result').getByRole('button', { name: 'Zurücknehmen' })
  await expect(undo).toBeVisible()

  for (const s of scenarios) {
    await page.setViewportSize({ width: s.width, height: s.height })
    await setInsets(page, s.insets)
    await expectClear(page, s.name, s)
    // Die Liste scrollt für sich: Ihr letzter Eintrag muss ganz über den unteren Rand kommen.
    await page.locator('.scanner-list').evaluate((el) => el.scrollTo(0, el.scrollHeight))
    const last = await page.locator('.scanner-list > :last-child').boundingBox()
    expect((last?.y ?? 0) + (last?.height ?? 0), `${s.name}: Ende der Liste`).toBeLessThanOrEqual(
      s.height - s.insets.bottom,
    )
    // Kamera und Liste bleiben beide benutzbar, auch im Querformat.
    const camera = await page.locator('.scanner-camera').boundingBox()
    const list = await page.locator('.scanner-list').boundingBox()
    expect(camera?.height, `${s.name}: Höhe der Kamera`).toBeGreaterThan(150)
    // Über dem Ergebnis bleibt vom Bild genug frei, um den nächsten Code zu treffen.
    const result = await page.locator('.scanner-result').boundingBox()
    expect((result?.y ?? 0) - (camera?.y ?? 0), `${s.name}: freies Kamerabild`).toBeGreaterThan(100)
    expect(list?.height, `${s.name}: Höhe der Liste`).toBeGreaterThan(100)
    await page.screenshot({ path: `test-results/screens/scanner-${s.name}.png` })
  }

  // Auf kleinen Bildschirmen und mit großer Schrift passt nicht alles in das Ergebnis. Der Knopf und nach einem Fehler
  // der Grund stehen trotzdem ohne Scrollen da, und über dem Ergebnis bleibt Kamerabild frei.
  await page.route('**/api/lead/assignments/x/attendance', (route) => route.abort())
  await setInsets(page, { top: 0, right: 0, bottom: 0, left: 0 })
  await undo.click()
  const alert = page.locator('.scanner-result .alert')
  await expect(alert).toBeVisible()
  for (const [width, height, fontSize] of [
    [320, 568, 16],
    [390, 664, 16],
    [844, 390, 16],
    [390, 844, 24],
    [390, 844, 32],
  ] as const) {
    await page.setViewportSize({ width, height })
    await page.evaluate((px) => {
      document.documentElement.style.fontSize = `${px}px`
    }, fontSize)
    const name = `${width} x ${height}, Schrift ${fontSize}px`
    const camera = await page.locator('.scanner-camera').boundingBox()
    const result = await page.locator('.scanner-result').boundingBox()
    const [top, bottom] = [result?.y ?? 0, (result?.y ?? 0) + (result?.height ?? 0)]
    expect(top - (camera?.y ?? 0), `${name}: freies Kamerabild`).toBeGreaterThan(90)
    const button = await undo.boundingBox()
    expect(button?.y ?? 0, `${name}: Knopf oben sichtbar`).toBeGreaterThanOrEqual(top)
    expect((button?.y ?? 0) + (button?.height ?? 0), `${name}: Knopf unten sichtbar`).toBeLessThanOrEqual(bottom + 0.5)
    const reason = await alert.boundingBox()
    expect(reason?.y ?? 0, `${name}: Meldung beginnt im Bild`).toBeGreaterThanOrEqual(top)
    const covered = (reason?.y ?? 0) + (reason?.height ?? 0) - (button?.y ?? 0)
    // Bei doppelter Schriftgröße darf ein Rest der Meldung erst nach dem Scrollen kommen.
    const hidden = fontSize > 24 ? 0.4 : 0
    expect(covered / (reason?.height ?? 1), `${name}: verdeckter Teil der Meldung`).toBeLessThanOrEqual(hidden)
    await page.screenshot({ path: `test-results/screens/scanner-fehler-${width}x${height}-${fontSize}.png` })
  }
})
