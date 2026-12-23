import { type BrowserContext, expect, type Page, test, type Worker } from '@playwright/test'

/**
 * Push-Empfang im Service Worker (LH-F-50, LH-F-52).
 *
 * Ein echtes Abo beim Push-Dienst legt der Test nicht an. Er stellt dem Service Worker die Nachricht über die
 * Entwicklerschnittstelle von Chromium zu (ServiceWorker.deliverPushMessage) und prüft Anzeige, Empfangsbestätigung
 * und Antippen. Das deckt den Weg ohne Declarative Web Push ab: Der Server schickt allen Push-Diensten außer Apple
 * die Nutzlast ohne `web_push`, und der Service Worker zeigt die Mitteilung an. Mit `web_push: 8030` zeigte Firefox
 * ab 162 die Mitteilung selbst an, ohne den Service Worker aufzurufen. Den Declarative-Weg (Nachrichten an Apple,
 * Safari zeigt die Mitteilung selbst an) deckt dieser Test nicht ab, er lässt sich nur auf echten Geräten prüfen.
 */

const ACK_ID = '7d3e0a35-2f61-4c55-9d2b-5d1f8b1f0f11'

/** Passwort der Testkonten, wie es der Seed setzt (apps/server/src/db/seed.ts). */
const SEED_PASSWORD = process.env.SEED_PASSWORD ?? 'testpasswort-123'

/**
 * Nutzlast, wie sie der Server für alle Push-Dienste außer Apple baut (apps/server/src/lib/push.ts,
 * buildPushPayload): ohne `web_push` und ohne `mutable`.
 */
function payload(origin: string) {
  return {
    notification: {
      title: 'Erinnerung: Hauptbar',
      body: 'Fr., 13.08. 18:00 Uhr',
      lang: 'de-DE',
      dir: 'ltr',
      navigate: `${origin}/helfer/schichten`,
      tag: 'assignment-1',
      icon: `${origin}/icons/icon-192.png`,
      data: { ack: ACK_ID, url: '/helfer/schichten' },
    },
  }
}

/**
 * Ziele, die der URL-Parser als fremde Adresse liest. Die Formen mit Backslash und Tab beginnen mit einem einzelnen
 * „/“ und sehen deshalb wie Pfade der App aus.
 */
const FOREIGN_TARGETS = [
  'https://example.org/fremd',
  '//example.org/fremd',
  '/\\example.org/fremd',
  '/\t/example.org/fremd',
]

interface ShownNotification {
  title: string
  body: string
  tag: string
  lang: string
  icon: string
  renotify: boolean | undefined
  data: unknown
}

async function setup(page: Page, context: BrowserContext, origin: string) {
  await context.grantPermissions(['notifications'], { origin })
  await page.goto('/')
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await expect.poll(() => context.serviceWorkers().length).toBeGreaterThan(0)
  const worker = context.serviceWorkers()[0] as Worker
  const cdp = await context.newCDPSession(page)
  const registrationId = new Promise<string>((resolve) => {
    cdp.on('ServiceWorker.workerRegistrationUpdated', (event) => {
      const id = event.registrations[0]?.registrationId
      if (id) resolve(id)
    })
  })
  await cdp.send('ServiceWorker.enable')
  const id = await registrationId
  // getNotifications() erst abfragen, wenn die Mitteilung angezeigt ist. Fragt der Test dazwischen, wenn Chromium sie
  // schon gespeichert, aber noch nicht als angezeigt vermerkt hat, entfernt Chromium den Eintrag, und die Mitteilung
  // taucht in keiner weiteren Abfrage auf.
  const deliver = (data: string) => cdp.send('ServiceWorker.deliverPushMessage', { origin, registrationId: id, data })
  /** Stellt die Nachricht zu und wartet auf die Empfangsbestätigung. Sie geht erst nach der Anzeige raus. */
  const deliverAndAwaitAck = async (message: ReturnType<typeof payload>) => {
    const ack = context.waitForEvent('request', (r) => r.url().endsWith('/api/push/ack'))
    await deliver(JSON.stringify(message))
    return ack
  }
  const shown = () =>
    worker.evaluate(async () => {
      const sw = self as unknown as ServiceWorkerGlobalScope
      const list = await sw.registration.getNotifications()
      return list.map(
        (n): ShownNotification => ({
          title: n.title,
          body: n.body,
          tag: n.tag,
          lang: n.lang,
          icon: n.icon,
          renotify: (n as Notification & { renotify?: boolean }).renotify,
          data: n.data,
        }),
      )
    })
  return { worker, deliver, deliverAndAwaitAck, shown }
}

/** Tippt die angezeigte Mitteilung mit diesem tag an. */
async function tap(worker: Worker, tag: string) {
  await worker.evaluate(async (tag) => {
    const sw = self as unknown as ServiceWorkerGlobalScope
    const [notification] = await sw.registration.getNotifications({ tag })
    if (!notification) throw new Error('Mitteilung fehlt')
    sw.dispatchEvent(new NotificationEvent('notificationclick', { notification }))
  }, tag)
}

test('Service Worker zeigt die Push-Nachricht an, bestätigt den Empfang und öffnet beim Antippen die Seite', async ({
  page,
  context,
  baseURL,
}) => {
  const origin = new URL(baseURL ?? 'http://localhost:3000').origin
  const { worker, deliverAndAwaitAck, shown } = await setup(page, context, origin)
  expect(await page.evaluate(() => Notification.permission)).toBe('granted')

  const request = await deliverAndAwaitAck(payload(origin))

  await expect.poll(shown).toEqual([
    {
      title: 'Erinnerung: Hauptbar',
      body: 'Fr., 13.08. 18:00 Uhr',
      tag: 'assignment-1',
      lang: 'de-DE',
      icon: `${origin}/icons/icon-192.png`,
      // Eine neue Nachricht zur selben Einteilung ersetzt die alte und soll dabei wieder auf sich aufmerksam machen.
      renotify: true,
      data: { url: '/helfer/schichten' },
    },
  ])
  expect(request.method()).toBe('POST')
  expect(request.postDataJSON()).toEqual({ id: ACK_ID })
  expect((await request.response())?.status()).toBe(204)

  // Antippen: Die offene App wechselt auf die Seite aus der Nachricht.
  await tap(worker, 'assignment-1')
  await expect(page).toHaveURL(/\/helfer\/schichten$/)
  await expect.poll(shown).toEqual([])
})

test('Service Worker zeigt auch bei unlesbarer Nutzlast eine Mitteilung', async ({ page, context, baseURL }) => {
  const origin = new URL(baseURL ?? 'http://localhost:3000').origin
  const { deliver, shown } = await setup(page, context, origin)

  // Jede Push-Nachricht muss sichtbar werden, sonst entzieht Safari auf iOS die Erlaubnis.
  await deliver('kein json')
  // Ohne lesbare Nutzlast gibt es keine Bestätigung, auf die der Test warten könnte.
  await page.waitForTimeout(500)
  await expect
    .poll(shown)
    .toMatchObject([{ title: 'Römersee Open Air', body: 'Neue Info zu deinen Schichten', data: { url: '/helfer' } }])
})

test('Service Worker öffnet keine fremden Adressen, weder aus der Nachricht noch beim Antippen', async ({
  page,
  context,
  baseURL,
}) => {
  const origin = new URL(baseURL ?? 'http://localhost:3000').origin
  const { worker, deliverAndAwaitAck, shown } = await setup(page, context, origin)

  for (const [index, target] of FOREIGN_TARGETS.entries()) {
    // Die Nachricht nennt ein fremdes Ziel: Angezeigt wird die Mitteilung mit dem Ersatzziel.
    const tag = `fremd-${index}`
    const message = payload(origin)
    message.notification.tag = tag
    message.notification.data.url = target
    await deliverAndAwaitAck(message)
    await expect.poll(async () => (await shown()).find((n) => n.tag === tag)?.data).toEqual({ url: '/helfer' })

    // Eine Mitteilung, die das fremde Ziel unverändert trägt, wird angetippt: Die App bleibt auf ihren Seiten.
    const rawTag = `roh-${index}`
    await page.goto('/')
    await worker.evaluate(
      async ({ rawTag, target }) => {
        const sw = self as unknown as ServiceWorkerGlobalScope
        await sw.registration.showNotification('Fremdes Ziel', { tag: rawTag, data: { url: target } })
      },
      { rawTag, target },
    )
    await tap(worker, rawTag)
    await expect(page).toHaveURL(`${origin}/helfer`)
  }
})

test('Profil bietet Push zum Einschalten an, wenn Mitteilungen erlaubt sind, und meldet vorher keine Gerätekennung', async ({
  page,
  context,
  baseURL,
}) => {
  const origin = new URL(baseURL ?? 'http://localhost:3000').origin
  await context.grantPermissions(['notifications'], { origin })
  const stateReports: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/push/state')) stateReports.push(request.postData() ?? '')
  })
  const email = `e2e-push-${Date.now()}@example.org`
  await page.goto('/registrieren')
  await page.getByLabel('Name', { exact: true }).fill('E2E Push')
  await page.getByLabel('E-Mail-Adresse').fill(email)
  await page.getByLabel('Passwort').fill('e2e-passwort-123')
  await page.getByLabel('Telefonnummer').fill('+49 000 1234567')
  await page.getByLabel('Geburtsjahr').fill('1990')
  await page.getByRole('checkbox', { name: /Datenschutzhinweise/ }).check()
  await page.getByRole('button', { name: 'Konto anlegen' }).click()
  await expect(page.getByRole('heading', { name: 'Meine Schichten' })).toBeVisible()
  await page.getByRole('link', { name: 'Profil' }).click()

  const section = page.getByTestId('push-section')
  await expect(section.getByText(/Push ist auf diesem Gerät aus\./)).toBeVisible()
  await expect(section.getByRole('button', { name: 'Push auf diesem Gerät einschalten' })).toBeEnabled()

  // Solange Push hier nie eingeschaltet war, entsteht keine Gerätekennung, und die App meldet dem Server nichts.
  expect(await page.evaluate(() => localStorage.getItem('roa.installationId'))).toBeNull()
  expect(stateReports).toEqual([])
})

test('Profil meldet, wenn sich der Push-Status nicht prüfen lässt, statt Push als ausgeschaltet zu zeigen', async ({
  page,
  context,
  baseURL,
}) => {
  const origin = new URL(baseURL ?? 'http://localhost:3000').origin
  await context.grantPermissions(['notifications'], { origin })
  // Anmelden mit einem Konto aus den Testdaten des Seeds. Der Server begrenzt Registrierungen je IP-Adresse
  // auf wenige pro Minute, deshalb legt nur ein Test dieser Datei ein Konto an.
  await page.goto('/anmelden')
  await page.getByLabel('E-Mail-Adresse').fill('helfer107@example.org')
  await page.getByLabel('Passwort').fill(SEED_PASSWORD)
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Meine Schichten' })).toBeVisible()
  // Mit gespeicherter Gerätekennung war Push hier schon einmal eingeschaltet. Dann gleicht die App mit dem Server ab.
  await page.evaluate(() => localStorage.setItem('roa.installationId', crypto.randomUUID()))
  await page.route('**/api/push/state', (route) => route.abort())
  await page.goto('/helfer/profil')

  const section = page.getByTestId('push-section')
  await expect(section.getByText(/lässt sich gerade nicht prüfen/)).toBeVisible()
  await expect(section.getByText(/Push ist auf diesem Gerät aus\./)).toBeHidden()
  await expect(section.getByRole('button', { name: 'Push auf diesem Gerät einschalten' })).toBeHidden()

  await page.unroute('**/api/push/state')
  await section.getByRole('button', { name: 'Erneut versuchen' }).click()
  await expect(section.getByText(/Push ist auf diesem Gerät aus\./)).toBeVisible()
})
