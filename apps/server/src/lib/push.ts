import { createECDH, createHash } from 'node:crypto'
import { getVapidHeaders, sendNotification } from 'web-push'

/** Kurzfassung einer Benachrichtigung für Web Push (LH-F-50). */
export interface PushMessage {
  title: string
  body: string
  /** Pfad in der App, den die Mitteilung beim Antippen öffnet */
  url: string
  /** Gleiche Kennung ersetzt eine ältere Mitteilung auf dem Gerät */
  tag?: string
}

/**
 * Ergebnis eines Push-Versuchs an alle Geräte einer Person:
 * `sent` = mindestens ein Push-Dienst hat die Nachricht angenommen (nicht: angezeigt, siehe RFC 8030, Abschnitt 5),
 * `no_subscription` = kein Gerät mit Push-Abo oder Push auf dem Server nicht eingerichtet,
 * `failed` = alle Versuche sind gescheitert.
 */
export type PushOutcome = 'sent' | 'no_subscription' | 'failed'

/**
 * Push-Dienste, an die der Server sendet. Die Adresse (endpoint) kommt vom Browser. Ohne diese Liste könnte jemand eine
 * beliebige Adresse eintragen und den Server Anfragen an fremde oder interne Rechner schicken lassen (SSRF).
 * Ein Eintrag mit Punkt am Anfang gilt für alle Unterdomains.
 * - fcm.googleapis.com: Chrome im Stable-Kanal (Chromium-Quelltext, components/push_messaging). Die Firebase-Doku
 *   „Configure your network for FCM“ belegt nur die Firewall-Freigabe dieses Rechners, nicht die Adressen der Browser.
 * - jmt17.google.com: Chrome Beta, Dev und Canary sowie Builds ohne Kanal (Chromium-Quelltext, wie oben).
 *   Nicht auf einem Gerät geprüft.
 * - updates.push.services.mozilla.com: Firefox (autopush-Doku)
 * - .push.apple.com: Safari und Web-Apps auf iPhone und iPad (Apple: „allow access for https://*.push.apple.com“)
 * - .notify.windows.com: Edge unter Windows (nur durch Entwicklerberichte belegt, keine Microsoft-Doku gefunden)
 */
export const DEFAULT_PUSH_HOSTS = [
  'fcm.googleapis.com',
  'jmt17.google.com',
  'updates.push.services.mozilla.com',
  '.push.apple.com',
  '.notify.windows.com',
] as const

/** Prüft eine Push-Adresse mit demselben URL-Parser, den auch der Versand nutzt. */
export function isAllowedPushEndpoint(endpoint: string, hosts: readonly string[] = DEFAULT_PUSH_HOSTS): boolean {
  if (endpoint.length > 2048) return false
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port !== '') return false
  const host = url.hostname.toLowerCase()
  return hosts.some((allowed) => {
    const a = allowed.toLowerCase()
    return a.startsWith('.') ? host.endsWith(a) && host.length > a.length : host === a
  })
}

/**
 * Höchstgröße der Nutzlast in Bytes. Die 4096 Bytes aus RFC 8030 gelten für den verschlüsselten Inhalt. Für Klartext
 * bleiben höchstens 3993 Bytes (RFC 8291), über die FCM-Brücke von autopush (z. B. Firefox auf Android, Folgerung)
 * höchstens 2744 Bytes verschlüsselt, also etwa 2640 Bytes Klartext (autopush-Doku). Deshalb knapp halten.
 */
export const MAX_PUSH_PAYLOAD_BYTES = 2000

/** Rechnername des Push-Dienstes aus der Push-Adresse, null bei einer unlesbaren Adresse. */
export function pushServiceHost(endpoint: string): string | null {
  try {
    return new URL(endpoint).hostname.toLowerCase()
  } catch {
    return null
  }
}

/** Gehört die Push-Adresse zu Apples Push-Dienst (`.push.apple.com`, siehe DEFAULT_PUSH_HOSTS)? */
export function isApplePushEndpoint(endpoint: string): boolean {
  return pushServiceHost(endpoint)?.endsWith('.push.apple.com') ?? false
}

/**
 * Nutzlast einer Push-Nachricht. Der Service Worker liest in beiden Formen `notification` und bestätigt den Empfang
 * mit `data.ack`.
 *
 * `declarative: true` (nur für Apples Push-Dienst): Format „Declarative Web Push“ nach der Push-API-Spezifikation des
 * W3C, erkennbar an `web_push: 8030`. Safari ab iOS/iPadOS 18.4 zeigt die Nachricht damit auch dann an, wenn kein
 * Service Worker läuft. `mutable: true` gibt sie zusätzlich an den Service Worker, damit er den Empfang bestätigt.
 * Das Feld steht doppelt: Die Spezifikation liest es am äußeren Objekt, WebKit bis einschließlich Safari 26.1 aber nur
 * in `notification` und erst ab Safari 26.2 außen (Apple, Safari 26.2 Release Notes; WebKit-Quelltext,
 * NotificationJSONParser.cpp). Ohne das innere Feld bekäme der Service Worker dort kein push-Ereignis und könnte nie
 * bestätigen.
 *
 * Sonst (alle anderen Dienste): dieselbe Struktur ohne `web_push` und ohne `mutable`, also eine gewöhnliche
 * Push-Nachricht, die der Service Worker selbst anzeigt. Das Declarative-Format darf an diese Dienste nicht gehen:
 * Firefox ab 162 zeigt solche Nachrichten selbst an, ohne den Service Worker aufzurufen (MDN, Versionshinweise zu
 * Firefox 162; Firefox-Quelltext, dom/push). Die Empfangsbestätigung bliebe dort immer aus.
 *
 * Beides ist an Quelltext und Versionshinweisen nachgelesen und nicht auf echten Geräten getestet.
 */
export function buildPushPayload(
  message: PushMessage,
  options: { publicUrl: string; ackId: string; declarative: boolean },
): string {
  const base = options.publicUrl.replace(/\/$/, '')
  const build = (body: string) => {
    const notification = {
      title: message.title,
      body,
      lang: 'de-DE',
      dir: 'ltr',
      navigate: `${base}${message.url}`,
      ...(message.tag ? { tag: message.tag } : {}),
      icon: `${base}/icons/icon-192.png`,
      data: { ack: options.ackId, url: message.url },
    }
    return JSON.stringify(
      options.declarative
        ? { web_push: 8030, notification: { ...notification, mutable: true }, mutable: true }
        : { notification },
    )
  }
  let body = message.body
  let payload = build(body)
  while (Buffer.byteLength(payload) > MAX_PUSH_PAYLOAD_BYTES && body.length > 0) {
    body = `${body.slice(0, Math.max(0, body.length - 50)).trimEnd()}…`
    if (body === '…') body = ''
    payload = build(body)
  }
  return payload
}

/**
 * Topic für den Push-Dienst: Eine neue Nachricht mit gleichem Topic ersetzt eine noch nicht zugestellte ältere
 * (RFC 8030, Abschnitt 5.4). Höchstens 32 Zeichen. Hex-Zeichen, weil die autopush-Doku sich bei „-“ und „_“
 * widerspricht.
 */
export function pushTopic(key: string): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 32)
}

export interface PushTarget {
  endpoint: string
  p256dh: string
  auth: string
}

export interface PushRequest {
  payload: string
  /** Sekunden, die der Push-Dienst die Nachricht für ein nicht erreichbares Gerät aufhebt */
  ttl: number
  urgency: 'normal' | 'high'
  topic?: string
}

/**
 * Antwort des Push-Dienstes, eingeordnet:
 * - accepted: angenommen (2xx). `ttl` ist der TTL-Header der Antwort, falls der Dienst die Frist gekürzt hat.
 * - gone: Abo existiert nicht mehr (404, 410). Das Abo wird gelöscht.
 * - rejected: Anfrage abgelehnt (400, 401, 403, 413 …). Meist ein Fehler auf Serverseite, z. B. die VAPID-Schlüssel.
 * - transient: vorübergehend (429, 5xx, Netzwerkfehler, Zeitüberschreitung).
 */
export type TransportResult =
  | { kind: 'accepted'; status: number; ttl: number | null }
  | { kind: 'gone' | 'rejected'; status: number; reason: string | null }
  | { kind: 'transient'; status: number | null; reason: string | null }

export type PushTransport = (target: PushTarget, request: PushRequest) => Promise<TransportResult>

export function classifyPushStatus(status: number): TransportResult['kind'] {
  if (status >= 200 && status < 300) return 'accepted'
  if (status === 404 || status === 410) return 'gone'
  if (status === 429 || status >= 500) return 'transient'
  return 'rejected'
}

/** Kurzer Grund aus der Fehlerantwort, z. B. `reason` bei Apple oder `errno` bei Mozilla. Nur fürs Protokoll. */
function reasonFrom(body: unknown, fallback: string | null): string | null {
  if (typeof body === 'string' && body.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(body) as { reason?: unknown; errno?: unknown; message?: unknown }
      const parts = [parsed.reason, parsed.errno !== undefined ? `errno ${parsed.errno}` : null, parsed.message]
      const text = parts.filter((p) => typeof p === 'string' || typeof p === 'number').join(', ')
      if (text) return text.slice(0, 200)
    } catch {
      // keine JSON-Antwort
    }
  }
  return fallback ? fallback.slice(0, 200) : null
}

function headerNumber(headers: Record<string, string | string[] | undefined>, name: string): number | null {
  const raw = headers[name]
  const value = Array.isArray(raw) ? raw[0] : raw
  if (value === undefined || !/^\d+$/.test(value.trim())) return null
  return Number(value)
}

export interface VapidConfig {
  subject: string
  publicKey: string
  privateKey: string
}

/** Gültigkeit des VAPID-Tokens. RFC 8292 erlaubt höchstens 24 Stunden. */
const VAPID_EXP_SECONDS = 12 * 3600
/** Neues Token nach 6 Stunden, also lange vor Ablauf. Apple bittet, höchstens einmal pro Stunde zu erneuern. */
const VAPID_RENEW_MS = 6 * 3600_000

/** Liefert den Authorization-Header je Push-Dienst und hält ihn 6 Stunden vor, statt bei jeder Nachricht neu zu signieren. */
export function createVapidAuth(vapid: VapidConfig, now: () => number = Date.now) {
  const cache = new Map<string, { header: string; renewAt: number }>()
  return (audience: string): string => {
    const hit = cache.get(audience)
    const t = now()
    if (hit && hit.renewAt > t) return hit.header
    const exp = Math.floor(t / 1000) + VAPID_EXP_SECONDS
    const { Authorization } = getVapidHeaders(
      audience,
      vapid.subject,
      vapid.publicKey,
      vapid.privateKey,
      'aes128gcm',
      exp,
    )
    cache.set(audience, { header: Authorization, renewAt: t + VAPID_RENEW_MS })
    return Authorization
  }
}

/** Prüft die VAPID-Angaben beim Start, damit ein Tippfehler nicht erst beim ersten Push auffällt. */
export function validateVapidConfig(vapid: VapidConfig): void {
  if (!/^(mailto:|https:\/\/)/.test(vapid.subject)) {
    throw new Error('VAPID_SUBJECT muss mit mailto: oder https:// beginnen.')
  }
  if (/^https:\/\/localhost([:/]|$)/i.test(vapid.subject) || /^mailto:[^?]*@localhost(\?|$)/i.test(vapid.subject)) {
    // Laut README von web-push lehnt Apple https://localhost mit BadJwtToken ab und „may reject“ auch
    // mailto:…@localhost. Einen anderen Beleg gibt es nicht: Apples Doku zu BadJwtToken nennt localhost nicht.
    throw new Error('VAPID_SUBJECT darf nicht auf localhost zeigen.')
  }
  // Probeweise signieren: web-push prüft dabei Schreibweise und Länge der Schlüssel, aber nicht, ob sie zusammengehören.
  // Mit einem falschen Paar müssten die Push-Dienste jede Nachricht ablehnen (RFC 8292, Abschnitt 4.2).
  createVapidAuth(vapid)('https://example.org')
  const ecdh = createECDH('prime256v1')
  ecdh.setPrivateKey(vapid.privateKey, 'base64url')
  if (!ecdh.getPublicKey().equals(Buffer.from(vapid.publicKey, 'base64url'))) {
    throw new Error('VAPID_PUBLIC_KEY und VAPID_PRIVATE_KEY gehören nicht zusammen.')
  }
}

/**
 * Grenze für eine ganze Anfrage an den Push-Dienst. Die Zustellung läuft Zeile für Zeile (notify/service.ts), eine
 * hängende Anfrage hielte alle weiteren Benachrichtigungen auf.
 */
export const PUSH_TOTAL_TIMEOUT_MS = 15_000

/** Bricht das Warten nach `ms` ab. Die Anfrage selbst läuft weiter, bis ihr Socket-Timeout greift. */
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Zeitüberschreitung nach ${ms} ms`)), ms)
    work.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

/** Versand über das npm-Paket web-push (Verschlüsselung nach RFC 8291, VAPID nach RFC 8292). */
export function createWebPushTransport(
  vapid: VapidConfig,
  options: { send?: typeof sendNotification; timeoutMs?: number; totalTimeoutMs?: number; now?: () => number } = {},
): PushTransport {
  const send = options.send ?? sendNotification
  const authFor = createVapidAuth(vapid, options.now)
  return async (target, request) => {
    const audience = new URL(target.endpoint).origin
    try {
      // Das Zeitlimit von web-push ist laut README nur ein Socket-Timeout (Leerlauf), keine Grenze für die ganze
      // Anfrage. Deshalb zusätzlich eine Gesamtgrenze. Läuft sie ab, gilt der Versuch als vorübergehend gescheitert,
      // und die Nachricht geht per E-Mail raus. Der Push-Dienst kann die Nachricht trotzdem noch annehmen.
      const res = await withTimeout(
        send({ endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } }, request.payload, {
          TTL: request.ttl,
          urgency: request.urgency,
          ...(request.topic ? { topic: request.topic } : {}),
          timeout: options.timeoutMs ?? 10_000,
          headers: { Authorization: authFor(audience) },
        }),
        options.totalTimeoutMs ?? PUSH_TOTAL_TIMEOUT_MS,
      )
      const ttl = headerNumber(res.headers, 'ttl')
      return { kind: 'accepted', status: res.statusCode, ttl: ttl !== null && ttl < request.ttl ? ttl : null }
    } catch (err) {
      const e = err as { statusCode?: unknown; body?: unknown; message?: unknown }
      const message = typeof e.message === 'string' ? e.message : String(err)
      if (typeof e.statusCode !== 'number') return { kind: 'transient', status: null, reason: message.slice(0, 200) }
      const kind = classifyPushStatus(e.statusCode)
      const reason = reasonFrom(e.body, null)
      if (kind === 'accepted') return { kind, status: e.statusCode, ttl: null }
      return { kind, status: e.statusCode, reason }
    }
  }
}
