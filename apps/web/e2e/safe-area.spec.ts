import { expect, type Page, test } from '@playwright/test'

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
          fixed: !!el.closest('.app-top, .bottom-nav'),
        }
      }),
  )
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
