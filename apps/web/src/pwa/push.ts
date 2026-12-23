import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiRequestError, get, post, put } from '../api/client'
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
const SERVER_KEY = ['push', 'key'] as const

/**
 * `unknown`: Der Status ließ sich nicht mit dem Server abgleichen (z. B. ohne Verbindung), oder der Service Worker ist
 * noch nicht bereit.
 */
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
  const id = crypto.randomUUID()
  writeStorage(INSTALLATION_KEY, id)
  // Nur ohne Speicher im Arbeitsspeicher halten. Sonst überlebte die Kennung dort das Abmelden in einem anderen Tab.
  if (readStorage(INSTALLATION_KEY) !== id) sessionInstallationId = id
  return id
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

/** Hat der Server das Abo endgültig abgelehnt (Abo erloschen, Adresse nicht zugelassen, Push nicht eingerichtet)? */
function isRejected(err: unknown): boolean {
  return err instanceof ApiRequestError && (err.status === 400 || err.status === 409)
}

/**
 * Trägt das Abo beim Server ein. Lehnt er es endgültig ab, meldet die App es im Browser
 * wieder ab. Sonst versuchte jede Statusmeldung dasselbe von Neuem.
 */
async function saveSubscription(sub: PushSubscription): Promise<void> {
  try {
    await put('/push/subscription', { subscription: sub.toJSON(), installationId: installationId() })
  } catch (err) {
    if (isRejected(err)) {
      writeStorage(PUSH_USER_KEY, null)
      await sub.unsubscribe().catch(() => false)
    }
    throw err
  }
}

let lastReport: { at: number; userId: string; permission: Permission; promise: Promise<PushReport> } | null = null
/** Serverschlüssel aus der letzten beantworteten Statusmeldung. undefined, solange keine Antwort einen genannt hat. */
let reportedKey: string | null | undefined

/**
 * Meldet dem Server, ob Push auf diesem Gerät noch erlaubt und abonniert ist, und liefert, ob er das Abo kennt.
 * Safari auf iOS meldet ein geändertes oder entzogenes Abo nicht von selbst. Kennt der Server ein Abo nicht mehr,
 * das diese Person hier eingeschaltet hatte, trägt die App es wieder ein.
 */
export function reportPushState(userId: string, options: { force?: boolean } = {}): Promise<PushReport> {
  const now = Date.now()
  const perm = permission()
  // Eine gemerkte Meldung gilt nur für dasselbe Konto und dieselbe Erlaubnis.
  if (
    !options.force &&
    lastReport?.userId === userId &&
    lastReport.permission === perm &&
    now - lastReport.at < REPORT_INTERVAL_MS
  ) {
    return lastReport.promise
  }
  const promise = sendPushState(userId).catch((): PushReport => 'unverified')
  const report = { at: now, userId, permission: perm, promise }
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
  reportedKey = publicKey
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
  try {
    await saveSubscription(sub)
  } catch (err) {
    if (isRejected(err)) return 'absent'
    throw err
  }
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
    if (!userId) {
      // Niemand angemeldet. Mit der Sitzung kann der Server auch das Abo dieses Geräts gelöscht haben (z. B. nach einem
      // Passwortwechsel auf einem anderen Gerät). Meldet sich dieselbe Person wieder an, muss die App deshalb neu
      // melden, statt die letzte Meldung weiterzuverwenden.
      lastReport = null
      return
    }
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
    queryKey: SERVER_KEY,
    queryFn: () => get<{ publicKey: string | null }>('/push/key'),
    staleTime: 60 * 60_000,
  })
  const publicKey = key.data?.publicKey
  const [state, setState] = useState<PushState>('checking')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [notAllowed, setNotAllowed] = useState(false)
  const reg = useRef<ServiceWorkerRegistration | null>(null)
  /** Zählt Prüfungen und Einschaltvorgänge. Eine Prüfung zeigt ihr Ergebnis nur, wenn danach nichts Neues begann. */
  const run = useRef(0)

  const check = useCallback(
    async (force = false) => {
      if (publicKey === undefined) return
      const current = ++run.current
      const show = (next: PushState) => {
        if (current !== run.current) return
        setState(next)
        // Fehler vom Einschalten gelten nur, solange Push noch aus ist.
        if (next !== 'inactive') {
          setError(null)
          setNotAllowed(false)
        }
      }
      if (publicKey === null) return show('not-configured')
      if (isIos() && !isStandalone()) return show('needs-install')
      if (!pushSupported()) return show('unsupported')
      reg.current = await registration()
      // In der gebauten App lädt der Service Worker beim ersten Besuch noch. Über den Browser sagt das nichts.
      if (!reg.current) return show(import.meta.env.PROD ? 'unknown' : 'unsupported')
      if (permission() === 'denied') {
        show('denied')
        await reportPushState(userId)
      } else {
        try {
          // Passt das Abo nicht zum gemerkten Serverschlüssel, neu melden statt eine gemerkte Meldung zu übernehmen.
          // Welcher von beiden veraltet ist, zeigt erst die Antwort des Servers: Ein altes Abo entfernt sendPushState()
          // schon hier, denn beim Einschalten darf vor subscribe() nichts warten, sonst verfällt auf iOS die Nutzeraktion
          // (Apple: subscribe direkt im Event-Handler aufrufen).
          const sub = await reg.current.pushManager.getSubscription()
          const otherKey = sub !== null && !hasServerKey(sub, publicKey)
          let report = await reportPushState(userId, { force: force || otherKey })
          // Passt die Meldung nicht zu dem Abo, das der Browser jetzt hat, neu melden. Beispiele: Die gemerkte Meldung
          // kennt noch ein Abo, das der Browser verworfen hat (Mitteilungen aus- und wieder eingeschaltet). Ein anderer
          // Tab hat Push aus- oder eingeschaltet. Oder diese Meldung begann vor dem Einschalten und kam erst danach beim
          // Server an, der dann das neue Abo gelöscht hat.
          const subscribed = (await reg.current.pushManager.getSubscription()) !== null
          if (report !== 'unverified' && (report === 'known') !== subscribed) {
            report = await reportPushState(userId, { force: true })
          }
          show(REPORT_STATE[report])
          // Der gemerkte Serverschlüssel ist überholt. Mit ihm entstünde beim Einschalten ein Abo, das nicht zum Server
          // passt. Neu laden statt übernehmen, weil auch die gemerkte Meldung die ältere von beiden sein kann.
          if (reportedKey !== undefined && reportedKey !== publicKey) {
            void qc.invalidateQueries({ queryKey: SERVER_KEY })
          }
        } catch {
          // Der Browser hat die Frage nach dem Abo abgelehnt. Ohne Ergebnis bliebe der Status für immer „wird geprüft“.
          show('unknown')
        }
      }
      // Bei der Meldung kann der Server ein Abo gelöscht oder eingetragen haben, die Zahl der Geräte steht im Konto.
      // Nicht darauf warten: Ohne Verbindung endet das Laden erst, wenn das Gerät wieder online ist.
      void qc.invalidateQueries({ queryKey: ME_KEY, exact: true })
    },
    [publicKey, userId, qc],
  )

  useEffect(() => {
    void check()
  }, [check])

  // War der Service Worker bei der Prüfung noch nicht bereit, neu prüfen, sobald er es ist.
  useEffect(() => {
    if (state !== 'unknown' || reg.current) return
    let active = true
    void navigator.serviceWorker.ready.then(() => {
      if (active) void check()
    })
    return () => {
      active = false
    }
  }, [state, check])

  // Neu prüfen, wenn die App nach vorn kommt oder das Gerät wieder online ist. Die Erlaubnis kann sich inzwischen in
  // den Einstellungen geändert haben. Nicht während Ein- oder Ausschalten und nicht während der ersten Prüfung.
  useEffect(() => {
    if (busy || state === 'checking') return
    const again = () => {
      if (document.visibilityState === 'visible') void check()
    }
    window.addEventListener('online', again)
    document.addEventListener('visibilitychange', again)
    return () => {
      window.removeEventListener('online', again)
      document.removeEventListener('visibilitychange', again)
    }
  }, [busy, state, check])

  const enable = () => {
    const registration = reg.current
    if (!registration || !publicKey) return
    // Eine Prüfung, die noch läuft, kennt das neue Abo nicht und darf „eingeschaltet“ nicht überschreiben.
    run.current++
    setBusy(true)
    setError(null)
    setNotAllowed(false)
    // Fragt die Erlaubnis ab, falls nötig. Muss direkt in der Nutzeraktion laufen.
    registration.pushManager
      .subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) })
      .then(async (sub) => {
        // Vor dem Eintragen festhalten, wer Push hier einschaltet. Eine Statusmeldung, die währenddessen läuft (z. B. in
        // einem zweiten Tab), hielte das Abo sonst für ein fremdes und meldete es ab. Dasselbe geschähe später, wenn
        // der Server das Abo speichert und nur seine Antwort verloren geht.
        writeStorage(PUSH_USER_KEY, userId)
        try {
          await saveSubscription(sub)
        } finally {
          // Die gemerkte Meldung stammt aus der Zeit ohne dieses Abo.
          lastReport = null
        }
        setState('active')
        void qc.invalidateQueries({ queryKey: ME_KEY, exact: true })
      })
      .catch((err: unknown) => {
        if (permission() === 'denied') setState('denied')
        else if (err instanceof DOMException && err.name === 'NotAllowedError') setNotAllowed(true)
        else {
          setError(err)
          // Die Sitzung ist beendet: Das Konto neu laden, danach zeigt die App die Anmeldung (wie in query-client.ts).
          if (err instanceof ApiRequestError && err.code === 'unauthorized') {
            void qc.invalidateQueries({ queryKey: ME_KEY, exact: true })
          }
        }
      })
      .finally(() => setBusy(false))
  }

  const disable = () => {
    setBusy(true)
    setError(null)
    disablePushOnDevice({ tellServer: true })
      .then(() => check(true))
      .finally(() => setBusy(false))
  }

  const retry = () => {
    setBusy(true)
    check().finally(() => setBusy(false))
  }

  // Fehlt ohne Verbindung schon der Schlüssel des Servers, bleibt der Status „wird geprüft“, die Fehlermeldung
  // erklärt warum. Wartet die Abfrage darauf, dass das Gerät wieder online ist (isPaused), steht der Grund nur in
  // failureReason.
  const keyError = key.error ?? (key.isPaused ? key.failureReason : null)
  return {
    state,
    busy,
    error: error ?? (publicKey === undefined ? keyError : null),
    notAllowed,
    enable,
    disable,
    retry,
  }
}
