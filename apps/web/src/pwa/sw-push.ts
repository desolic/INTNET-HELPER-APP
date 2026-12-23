/// <reference lib="webworker" />
import { safeInternalPath } from '../lib/safe-path'

/**
 * Push-Empfang im Service Worker (LH-F-50, LH-F-52).
 *
 * Der Server wählt das Format der Nachricht je Push-Dienst (apps/server/src/lib/push.ts):
 * - Apple (Endpoints unter `.push.apple.com`) bekommt „Declarative Web Push“ (Push-API-Spezifikation des W3C) mit
 *   `mutable: true`. Safari ab iOS/iPadOS 18.4 zeigt die Mitteilung selbst an. Wegen `mutable` läuft vorher das
 *   push-Ereignis, mit der Mitteilung in `event.notification` und ohne `event.data`. Ruft der Service Worker kein
 *   showNotification auf, zeigt der Browser die mitgeschickte Mitteilung. WebKit liest `mutable` bis Safari 26.1 nur
 *   in `notification` und ab 26.2 außen, der Server schreibt es deshalb an beide Stellen.
 * - Alle anderen Dienste bekommen dieselbe Struktur ohne `web_push`. Der Browser liefert das JSON als `event.data`,
 *   und der Service Worker zeigt die Mitteilung selbst an. Mit `web_push: 8030` zeigte Firefox ab 162 die Mitteilung
 *   selbst an, ohne den Service Worker aufzurufen. Dann bliebe die Empfangsbestätigung immer aus.
 *
 * Der Service Worker bestätigt den Empfang (/api/push/ack). Ohne Bestätigung schickt der Server die Nachricht nach
 * einer Frist per E-Mail. Was „bestätigt“ heißt, hängt vom Weg ab:
 * - Ohne Declarative Web Push ist die Mitteilung angezeigt, danach geht die Bestätigung raus.
 * - Mit Declarative Web Push geht die Bestätigung vor der Anzeige raus, denn der Browser zeigt die Mitteilung erst
 *   an, wenn das push-Ereignis fertig ist. „Bestätigt“ heißt dort nur: Der Service Worker ist gelaufen.
 *
 * Wichtig für iOS: Jede Push-Nachricht muss sichtbar angezeigt werden, sonst entzieht Safari die Erlaubnis.
 *
 * Der Weg ohne Declarative Web Push ist in Chromium (Emulation) geprüft. Der Declarative-Weg ist nur an
 * Spezifikation und Browser-Quelltext nachvollzogen. Auf echten Geräten ist beides nicht getestet.
 */

interface NotificationData {
  ack?: string
  url?: string
}

/** Nutzlast des Servers. Die Mitteilung steht in beiden Formaten in `notification`, `web_push` nur an Apple. */
interface PushMessage {
  web_push?: number
  notification?: {
    title?: string
    body?: string
    lang?: string
    dir?: NotificationDirection
    tag?: string
    icon?: string
    data?: NotificationData
  }
}

/** push-Ereignis mit der mitgeschickten Mitteilung (Declarative Web Push). Fehlt in den TypeScript-Typen. */
type DeclarativePushEvent = PushEvent & { readonly notification?: Notification | null }

/** `renotify` gehört zu den Optionen von showNotification (Notifications-Spezifikation), fehlt aber in den Typen. */
type RenotifyOptions = NotificationOptions & { renotify?: boolean }

const FALLBACK_TITLE = 'Römersee Open Air'
const FALLBACK_BODY = 'Neue Info zu deinen Schichten'
/** So lange hält der Service Worker die Anzeige im Declarative-Weg höchstens für die Empfangsbestätigung auf. */
const DECLARATIVE_ACK_WAIT_MS = 3000

export function registerPushHandlers(sw: ServiceWorkerGlobalScope): void {
  sw.addEventListener('push', (event) => {
    event.waitUntil(handlePush(sw, event as DeclarativePushEvent))
  })

  // Nur für selbst angezeigte Mitteilungen. Bei einer Mitteilung mit Ziel-URL (navigate) öffnet der Browser die Seite
  // selbst und löst dieses Ereignis nicht aus (Notifications-Spezifikation).
  // Das Ziel wird beim Anzeigen und hier noch einmal geprüft: Geöffnet werden nur Pfade dieser App.
  sw.addEventListener('notificationclick', (event) => {
    event.notification.close()
    const data = (event.notification.data ?? {}) as NotificationData
    event.waitUntil(openApp(sw, safeInternalPath(data.url, sw.location.origin)))
  })

  // Der Browser hat das Abo verworfen oder geändert. Firefox (ab 137) nennt dabei nur das alte Abo, der Service Worker
  // abonniert dann neu. Chrome (ab 138) meldet nur eine wieder erteilte Erlaubnis und nennt kein Abo. Dort geschieht
  // hier nichts, und Push bleibt aus, bis die Person es im Profil einschaltet. Safari auf iOS löst das Ereignis nicht
  // aus. Dort meldet die App beim Start, ob das Abo noch stimmt (pwa/push.ts).
  sw.addEventListener('pushsubscriptionchange', (event) => {
    event.waitUntil(renewSubscription(sw, event))
  })
}

async function handlePush(sw: ServiceWorkerGlobalScope, event: DeclarativePushEvent): Promise<void> {
  if (event.notification) {
    // Declarative Web Push: Der Browser zeigt die mitgeschickte Mitteilung selbst an, aber erst, wenn dieses Ereignis
    // fertig ist (Push-API, „Receiving a Push Message“; im WebKit-Quelltext ebenso). Deshalb nur kurz auf die
    // Bestätigung warten. Der Abruf läuft danach mit keepalive weiter und kann noch ankommen.
    await atMost(acknowledge(sw, (event.notification.data as NotificationData | null)?.ack), DECLARATIVE_ACK_WAIT_MS)
    return
  }
  let message: PushMessage | null = null
  try {
    message = (event.data?.json() ?? null) as PushMessage | null
  } catch {
    message = null
  }
  const n = message?.notification
  const data: NotificationData = { url: safeInternalPath(n?.data?.url, sw.location.origin) }
  const options: RenotifyOptions = {
    body: n?.body ?? FALLBACK_BODY,
    lang: n?.lang ?? 'de-DE',
    dir: n?.dir ?? 'ltr',
    icon: n?.icon ?? '/icons/icon-192.png',
    // Alle Nachrichten zu einer Einteilung tragen dasselbe tag, die neue ersetzt die alte. Ohne renotify geschieht
    // das ohne Ton und Vibration (Notifications-Spezifikation; für Chrome auf Android am Chromium-Quelltext
    // nachgelesen, wie iOS gleiche tags behandelt, ist unbelegt). renotify ohne tag ist ein TypeError.
    ...(n?.tag ? { tag: n.tag, renotify: true } : {}),
    data,
  }
  await sw.registration.showNotification(n?.title || FALLBACK_TITLE, options)
  await acknowledge(sw, n?.data?.ack)
}

/** Wartet auf das Promise, aber höchstens die angegebene Zeit. Was dahinter läuft, wird nicht abgebrochen. */
async function atMost(promise: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms)
  })
  try {
    await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/** Empfangsbestätigung an den Server. Scheitert sie, geht die Nachricht nach der Frist zusätzlich per E-Mail raus. */
async function acknowledge(sw: ServiceWorkerGlobalScope, id: string | undefined): Promise<void> {
  if (!id) return
  try {
    await fetch(new URL('/api/push/ack', sw.location.origin), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id }),
      credentials: 'omit',
      keepalive: true,
    })
  } catch {
    // Kein Netz: Die E-Mail ist der Ersatz.
  }
}

async function openApp(sw: ServiceWorkerGlobalScope, path: string): Promise<void> {
  const target = new URL(path, sw.location.origin).href
  const windows = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const existing = windows.find((c) => new URL(c.url).origin === sw.location.origin)
  if (existing) {
    const focused = await existing.focus().catch(() => existing)
    // navigate() geht nur bei Fenstern, die dieser Service Worker steuert.
    await focused.navigate(target).catch(() => undefined)
    return
  }
  await sw.clients.openWindow(target)
}

async function renewSubscription(sw: ServiceWorkerGlobalScope, event: PushSubscriptionChangeEvent): Promise<void> {
  const old = event.oldSubscription
  if (!old) return
  try {
    const next =
      event.newSubscription ??
      (await sw.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: old.options.applicationServerKey,
      }))
    await fetch(new URL('/api/push/renew', sw.location.origin), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ oldEndpoint: old.endpoint, subscription: next.toJSON() }),
      credentials: 'same-origin',
    })
  } catch {
    // Die App gleicht das Abo beim nächsten Start ab.
  }
}
