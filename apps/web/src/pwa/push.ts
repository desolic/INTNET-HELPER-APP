import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { get, post, put } from '../api/client'
import { isIos, isStandalone } from './install'

/**
 * Web Push auf diesem Gerät (LH-F-50). Der Server sendet nur an Geräte, deren Abo er kennt. Kommt Push nicht an,
 * schickt er die Nachricht per E-Mail (LH-F-52).
 */

const INSTALLATION_KEY = 'roa.installationId'
/** Konto, für das Push auf diesem Gerät eingeschaltet wurde. Nur dafür stellt die App ein verlorenes Abo wieder her. */
const PUSH_USER_KEY = 'roa.pushUser'
/** Statusmeldung an den Server höchstens so oft, außer nach einer Änderung */
const REPORT_INTERVAL_MS = 5 * 60_000
/** Wie qk.me in api/queries.ts. Nicht importiert, weil queries.ts beim Abmelden dieses Modul nutzt. */
const ME_KEY = ['me'] as const

/** `unknown`: Der Status ließ sich nicht mit dem Server abgleichen (z. B. ohne Verbindung). */
export type PushState =
  | 'checking'
  | 'not-configured'
  | 'needs-install'
  | 'unsupported'
  | 'denied'
  | 'active'
  | 'inactive'
  | 'unknown'

/**
 * Ergebnis einer Statusmeldung:
 * - `known`: Der Server kennt das Abo dieses Geräts.
 * - `absent`: Dieses Gerät hat kein Abo, das der Server kennt.
 * - `unverified`: Die Meldung ist gescheitert (keine Verbindung, Fehler des Servers, Service Worker nicht bereit).
 *   Über das Abo sagt das nichts.
 */
export type PushReport = 'known' | 'absent' | 'unverified'

type Permission = 'granted' | 'denied' | 'default' | 'unsupported'

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // Speicher nicht verfügbar (z. B. privater Modus). Dann gilt die Kennung nur für diese Sitzung.
  }
}

let sessionInstallationId: string | null = null

/** Kennung dieser App-Installation, falls es schon eine gibt. null, solange Push hier nie eingeschaltet wurde. */
function storedInstallationId(): string | null {
  return readStorage(INSTALLATION_KEY) ?? sessionInstallationId
}

/**
 * Zufällige Kennung dieser App-Installation. Damit ersetzt der Server alte Abos desselben Geräts. Sie entsteht erst,
 * wenn Push auf dem Gerät eingeschaltet wird oder der Browser schon ein Abo hat, und verschwindet beim Abmelden und
 * beim Löschen des Kontos wieder (forgetInstallation).
 */
function installationId(): string {
  const stored = storedInstallationId()
  if (stored) return stored
  sessionInstallationId = crypto.randomUUID()
  writeStorage(INSTALLATION_KEY, sessionInstallationId)
  return sessionInstallationId
}

function forgetInstallation(): void {
  sessionInstallationId = null
  writeStorage(INSTALLATION_KEY, null)
}

export function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

function permission(): Permission {
  return 'Notification' in window ? Notification.permission : 'unsupported'
}

/** Registrierung des Service Workers. null, wenn keiner läuft (z. B. im Entwicklungsmodus). */
async function registration(timeoutMs = 4000): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null
  // Im Entwicklungsmodus registriert die App keinen Service Worker (pwa/register.ts). Dann nicht warten.
  if (!import.meta.env.PROD) return (await navigator.serviceWorker.getRegistration()) ?? null
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs)
  })
  try {
    return await Promise.race([navigator.serviceWorker.ready, timeout])
  } finally {
    clearTimeout(timer)
  }
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

function sameKey(a: ArrayBuffer | null, b: Uint8Array): boolean {
  if (!a || a.byteLength !== b.byteLength) return false
  const view = new Uint8Array(a)
  return view.every((v, i) => v === b[i])
}

/** Gehört das Abo zum öffentlichen Schlüssel des Servers (base64url)? */
function hasServerKey(sub: PushSubscription, publicKey: string): boolean {
  return sameKey(sub.options.applicationServerKey, keyBytes(publicKey))
}

let lastReport: { at: number; userId: string; promise: Promise<PushReport> } | null = null

/**
 * Meldet dem Server, ob Push auf diesem Gerät noch erlaubt und abonniert ist, und liefert, ob er das Abo kennt.
 * Safari auf iOS meldet ein geändertes oder entzogenes Abo nicht von selbst. Kennt der Server ein Abo nicht mehr,
 * das diese Person hier eingeschaltet hatte, trägt die App es wieder ein.
 */
export function reportPushState(userId: string, options: { force?: boolean } = {}): Promise<PushReport> {
  const now = Date.now()
  if (!options.force && lastReport && lastReport.userId === userId && now - lastReport.at < REPORT_INTERVAL_MS) {
    return lastReport.promise
  }
  const promise = sendPushState(userId).catch((): PushReport => 'unverified')
  const report = { at: now, userId, promise }
  lastReport = report
  // Eine gescheiterte Meldung nicht merken: Der nächste Anlass (z. B. Wechsel in den Vordergrund) meldet neu.
  void promise.then((result) => {
    if (result === 'unverified' && lastReport === report) lastReport = null
  })
  return promise
}

async function sendPushState(userId: string): Promise<PushReport> {
  if (!pushSupported()) return 'absent'
  const reg = await registration()
  // Der Service Worker ist (noch) nicht bereit: Es wurde nichts gemeldet und nichts geprüft.
  if (!reg) return 'unverified'
  const sub = await reg.pushManager.getSubscription()
  // Ohne Abo und ohne Kennung war Push auf diesem Gerät nie eingeschaltet. Dann gibt es dem Server nichts zu melden
  // und bei ihm nichts aufzuräumen, und es soll auch keine Kennung entstehen.
  if (!sub && !storedInstallationId()) return 'absent'
  const perm = permission()
  // publicKey fehlt in der Antwort eines Servers, der noch auf älterem Stand ist. Dann entfällt der Schlüsselvergleich.
  const { known, publicKey } = await post<{ known: boolean; publicKey?: string | null }>('/push/state', {
    installationId: installationId(),
    endpoint: sub?.endpoint ?? null,
    permission: perm,
  })
  if (!sub) return 'absent'
  if (typeof publicKey === 'string' && !hasServerKey(sub, publicKey)) {
    // Ein Abo gilt nur für den Serverschlüssel, mit dem es angelegt wurde (RFC 8292). Nach einem Schlüsselwechsel
    // ist es nicht mehr zu gebrauchen: nicht wiederherstellen, sondern auf beiden Seiten entfernen.
    if (known) await post('/push/unsubscribe', { endpoint: sub.endpoint })
    await sub.unsubscribe().catch(() => false)
    return 'absent'
  }
  if (known) return 'known'
  if (readStorage(PUSH_USER_KEY) !== userId) {
    // Das Abo in diesem Browser hat ein anderes Konto eingeschaltet, oder es lässt sich keinem Konto zuordnen
    // (z. B. Anmeldung auf einem geteilten Gerät ohne vorheriges Abmelden). Ohne Abmelden zeigte das Gerät weiter
    // die Mitteilungen des anderen Kontos an und bestätigte sie.
    await sub.unsubscribe().catch(() => false)
    writeStorage(PUSH_USER_KEY, null)
    return 'absent'
  }
  // publicKey null: Push ist auf dem Server nicht eingerichtet, er nähme das Abo nicht an.
  if (perm !== 'granted' || publicKey === null) return 'absent'
  await put('/push/subscription', { subscription: sub.toJSON(), installationId: installationId() })
  return 'known'
}

const REPORT_STATE: Record<PushReport, PushState> = { known: 'active', absent: 'inactive', unverified: 'unknown' }

/**
 * Zahl der weiteren Geräte mit Push. null, solange der Status dieses Geräts nicht feststeht: Dann ist offen, ob
 * das eigene Gerät in der Zahl des Servers enthalten ist.
 */
export function otherPushDevices(state: PushState, deviceCount: number): number | null {
  if (state === 'checking' || state === 'unknown') return null
  return Math.max(0, deviceCount - (state === 'active' ? 1 : 0))
}

/**
 * Endpoint des Push-Abos in diesem Browser, null ohne Abo. Die App schickt ihn beim Abmelden mit, damit der Server
 * das Abo zusammen mit der Sitzung löscht.
 */
export async function currentPushEndpoint(): Promise<string | null> {
  if (!pushSupported()) return null
  try {
    const reg = await registration(2000)
    return (await reg?.pushManager.getSubscription())?.endpoint ?? null
  } catch {
    return null
  }
}

/**
 * Push auf diesem Gerät abschalten: beim Ausschalten im Profil, nach dem Abmelden und nach dem Löschen des Kontos.
 * Fehler werden ignoriert, damit der Aufrufer danach in jedem Fall weitermachen kann.
 *
 * `forgetDevice` entfernt auch die Gerätekennung. Das gilt für Abmelden und Kontolöschung, damit sie nicht für das
 * nächste Konto auf dem Gerät weiterlebt. Beim Ausschalten im Profil bleibt sie: Kam die Meldung an den Server nicht
 * an, räumt er mit ihr bei der nächsten Statusmeldung das Abo dieses Geräts auf.
 */
export async function disablePushOnDevice(options: { tellServer: boolean; forgetDevice?: boolean }): Promise<void> {
  writeStorage(PUSH_USER_KEY, null)
  if (options.forgetDevice) forgetInstallation()
  lastReport = null
  if (!pushSupported()) return
  try {
    const reg = await registration(2000)
    const sub = await reg?.pushManager.getSubscription()
    if (!sub) return
    if (options.tellServer) await post('/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => undefined)
    // Chrome und Firefox lehnen danach ab (404/410), der Server löscht das Abo dann. Apple garantiert das nicht
    // (WebKit-Bug 249766). Dort greift die Frist ohne Bestätigung, und die Nachricht kommt per E-Mail.
    await sub.unsubscribe()
  } catch {
    // Nichts zu tun
  }
}

/** Meldet regelmäßig den Push-Status dieses Geräts: beim Start und wenn die App wieder in den Vordergrund kommt. */
export function usePushStateReport(userId: string | undefined): void {
  useEffect(() => {
    if (!userId) return
    void reportPushState(userId)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reportPushState(userId)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [userId])
}

/** Push-Schalter im Profil */
export function usePush(userId: string) {
  const qc = useQueryClient()
  const key = useQuery({
    queryKey: ['push', 'key'],
    queryFn: () => get<{ publicKey: string | null }>('/push/key'),
    staleTime: 60 * 60_000,
  })
  const publicKey = key.data?.publicKey
  const [state, setState] = useState<PushState>('checking')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [notAllowed, setNotAllowed] = useState(false)
  const reg = useRef<ServiceWorkerRegistration | null>(null)

  const check = useCallback(
    async (force = false) => {
      if (publicKey === undefined) return
      if (publicKey === null) return setState('not-configured')
      if (isIos() && !isStandalone()) return setState('needs-install')
      if (!pushSupported()) return setState('unsupported')
      reg.current = await registration()
      if (!reg.current) return setState('unsupported')
      if (permission() === 'denied') {
        void reportPushState(userId, { force: true })
        return setState('denied')
      }
      // Abo mit einem alten Serverschlüssel vorher entfernen. Beim Einschalten darf vor subscribe() nichts warten,
      // sonst verfällt auf iOS die Nutzeraktion (Apple: subscribe direkt im Event-Handler aufrufen).
      const sub = await reg.current.pushManager.getSubscription()
      const staleKey = sub !== null && !hasServerKey(sub, publicKey)
      if (staleKey) await sub.unsubscribe().catch(() => undefined)
      // Nach dem Entfernen neu melden. Eine gemerkte Meldung stammt noch aus der Zeit mit dem alten Abo und hieße
      // „eingeschaltet“, und der Server behielte das Abo bis zur nächsten Meldung.
      const report = await reportPushState(userId, { force: force || staleKey })
      setState(REPORT_STATE[report])
    },
    [publicKey, userId],
  )

  useEffect(() => {
    void check()
  }, [check])

  // Ließ sich der Status nicht prüfen, neu versuchen, sobald das Gerät wieder online ist oder die App nach vorn kommt.
  useEffect(() => {
    if (state !== 'unknown') return
    const again = () => {
      if (document.visibilityState === 'visible') void check()
    }
    window.addEventListener('online', again)
    document.addEventListener('visibilitychange', again)
    return () => {
      window.removeEventListener('online', again)
      document.removeEventListener('visibilitychange', again)
    }
  }, [state, check])

  const enable = () => {
    const registration = reg.current
    if (!registration || !publicKey) return
    setBusy(true)
    setError(null)
    setNotAllowed(false)
    // Fragt die Erlaubnis ab, falls nötig. Muss direkt in der Nutzeraktion laufen.
    registration.pushManager
      .subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) })
      .then(async (sub) => {
        await put('/push/subscription', { subscription: sub.toJSON(), installationId: installationId() })
        writeStorage(PUSH_USER_KEY, userId)
        lastReport = null
        setState('active')
        await qc.invalidateQueries({ queryKey: ME_KEY })
      })
      .catch((err: unknown) => {
        if (permission() === 'denied') setState('denied')
        else if (err instanceof DOMException && err.name === 'NotAllowedError') setNotAllowed(true)
        else setError(err)
      })
      .finally(() => setBusy(false))
  }

  const disable = () => {
    setBusy(true)
    setError(null)
    disablePushOnDevice({ tellServer: true })
      .then(() => check(true))
      .then(() => qc.invalidateQueries({ queryKey: ME_KEY }))
      .finally(() => setBusy(false))
  }

  const retry = () => {
    setBusy(true)
    check().finally(() => setBusy(false))
  }

  // Fehlt ohne Verbindung schon der Schlüssel des Servers, bleibt der Status „wird geprüft“, die Fehlermeldung
  // erklärt warum.
  return {
    state,
    busy,
    error: error ?? (publicKey === undefined ? key.error : null),
    notAllowed,
    enable,
    disable,
    retry,
  }
}
