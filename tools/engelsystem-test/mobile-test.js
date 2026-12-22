// Mobile-Test des Engelsystems: Registrierung, Login, Schichtliste, Eintragen, eigene Schichten.
// Aufruf: node mobile-test.js <Ausgabeordner>
const { chromium, devices } = require('playwright')
const fs = require('fs')
const path = require('path')

const out = process.argv[2]
const BASE = 'http://localhost:8080'

async function overflow(page) {
  return page.evaluate(() => {
    const d = document.documentElement
    const wide = [...document.querySelectorAll('body *')]
      .filter((el) => el.getBoundingClientRect().right > d.clientWidth + 1)
      .slice(0, 5)
      .map(
        (el) =>
          el.tagName.toLowerCase() +
          (el.id ? '#' + el.id : '') +
          (el.className && typeof el.className === 'string'
            ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.')
            : ''),
      )
    return {
      scrollWidth: d.scrollWidth,
      clientWidth: d.clientWidth,
      horizontalScroll: d.scrollWidth > d.clientWidth,
      wide,
    }
  })
}

async function run(deviceName, user) {
  const dir = path.join(out, deviceName.replace(/\s+/g, '-').toLowerCase())
  fs.mkdirSync(dir, { recursive: true })
  const browser = await chromium.launch()
  const context = await browser.newContext({ ...devices[deviceName], locale: 'de-DE' })
  const page = await context.newPage()
  const report = { device: deviceName, viewport: devices[deviceName].viewport, steps: [] }
  const consoleErrors = []
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text())
  })

  async function shot(name) {
    const file = path.join(dir, name + '.png')
    await page.screenshot({ path: file, fullPage: true })
    report.steps.push({ step: name, url: page.url(), title: await page.title(), ...(await overflow(page)) })
  }

  // 1. Registrierung auf Deutsch
  await page.goto(BASE + '/register?set-locale=de_DE')
  await shot('01-registrierung')
  await page.fill('#username', user)
  await page.fill('#password', 'Testpasswort123')
  await page.fill('#password_confirmation', 'Testpasswort123')
  await page.fill('#email', user + '@example.org')
  const arrival = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  await page.fill('#planned_arrival_date', arrival)
  await page.fill('#mobile', '000 0000000')
  await page.check('#angel_types_1') // Bar
  await page.click('button[name="register-submit"]')
  await page.waitForLoadState('networkidle')
  await shot('02-nach-registrierung')

  // 2. Login, falls nicht automatisch eingeloggt
  if (await page.locator('input[name="login"]').count()) {
    await page.fill('input[name="login"]', user)
    await page.fill('input[name="password"]', 'Testpasswort123')
    await page.click('[name="submit"]')
    await page.waitForLoadState('networkidle')
  }
  await shot('03-startseite')

  // 3. Navigation (Burger-Menü) aufklappen
  const toggler = page.locator('.navbar-toggler').first()
  if (await toggler.isVisible()) {
    await toggler.click()
    await page.waitForTimeout(500)
    await shot('04-menue')
  }

  // 4. Schichtliste
  await page.goto(BASE + '/user-shifts')
  await page.waitForLoadState('networkidle')
  await shot('05-schichtliste')

  // 5. Schicht ansehen und eintragen (über die Links der Schichtliste)
  const detail = page.locator('a:has-text("Bar Abend"), a:has-text("18:00 - 22:00")').first()
  if (await detail.count()) {
    report.detailUrl = await detail.getAttribute('href')
    await page.goto(report.detailUrl)
    await page.waitForLoadState('networkidle')
    await shot('06-schicht-detail')
  }
  const signup = page.locator('a:has-text("Eintragen")').first()
  report.signupLinkFound = (await signup.count()) > 0
  if (report.signupLinkFound) {
    report.signupUrl = await signup.getAttribute('href')
    await signup.click()
    await page.waitForLoadState('networkidle')
    await shot('07-eintragen-formular')
    const submit = page.locator('form button[type="submit"], form input[type="submit"]').last()
    if (await submit.count()) {
      await submit.click()
      await page.waitForLoadState('networkidle')
      await shot('08-nach-eintragen')
    }
  }

  // 6. Eigene Schichten (Profil)
  const mine = page.locator('a:has-text("Meine Schichten")').first()
  if (await mine.count()) {
    report.myShiftsUrl = await mine.getAttribute('href')
    await page.goto(report.myShiftsUrl)
    await page.waitForLoadState('networkidle')
    await shot('09-meine-schichten')
  }
  // 7. iCal-Link vorhanden? Dann den Feed abrufen und die Termine zählen (Schlüssel wird nicht gespeichert).
  const icalHrefs = await page.locator('a[href*="/ical?key="]').evaluateAll((as) => as.map((a) => a.href))
  report.icalLinks = (await page.locator('a[href*="/ical"]').evaluateAll((as) => as.map((a) => a.href))).map((h) =>
    h.replace(/key=[^&]+/, 'key=…'),
  )
  if (icalHrefs.length) {
    const res = await page.request.get(icalHrefs[0])
    const body = await res.text()
    report.icalFeed = {
      status: res.status(),
      contentType: res.headers()['content-type'],
      events: (body.match(/^BEGIN:VEVENT/gm) || []).length,
      summaries: (body.match(/^SUMMARY:.*$/gm) || []).map((s) => s.slice(8).trim()),
    }
  }

  report.consoleErrors = consoleErrors
  await browser.close()
  return report
}

;(async () => {
  const reports = []
  reports.push(await run('iPhone 13', 'helfer_ios'))
  reports.push(await run('Pixel 7', 'helfer_android'))
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(reports, null, 2))
  for (const r of reports) {
    console.log(
      `\n== ${r.device} ${JSON.stringify(r.viewport)} signupLinkFound=${r.signupLinkFound} consoleErrors=${r.consoleErrors.length}`,
    )
    for (const s of r.steps)
      console.log(
        `${s.step.padEnd(24)} hscroll=${s.horizontalScroll} (${s.scrollWidth}/${s.clientWidth}) ${s.title} ${s.url}${s.wide.length ? ' wide: ' + s.wide.join(', ') : ''}`,
      )
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
