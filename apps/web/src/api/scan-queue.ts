import type { ScanInput } from '@roa/shared'
import { update } from 'idb-keyval'
import { useSyncExternalStore } from 'react'
import { ApiRequestError, post } from './client'
import type { ScanResult } from './types'

/**
 * Warteschlange für Scans der Bereichsleitung (LH-NF-02). Jeder Scan liegt in IndexedDB und verschwindet dort erst, wenn
 * der Server geantwortet hat. Ohne Verbindung geht er raus, sobald die App offen ist und den Server erreicht: Im
 * Hintergrund senden kann das iPhone nicht. Einen doppelt gesendeten Scan zählt der Server nur einmal (clientId).
 */
export interface QueuedScan extends Omit<ScanInput, 'ageSeconds'> {
  /** SHA-256 von qrPayload, zum Vergleich mit den eingeteilten Personen */
  qrHash: string
  /** Name laut geladener Übersicht, null, wenn die Person dort nicht steht */
  displayName: string | null
  /** Zeitpunkt nach der Uhr des Geräts, in Millisekunden */
  scannedAt: number
  /** Der Server hat den Scan abgelehnt, `at` ist der Zeitpunkt der Antwort. */
  error?: { code: string; details?: unknown; at: number }
}

interface ScanState {
  /** Wartende und abgelehnte Scans aller Konten auf diesem Gerät */
  scans: QueuedScan[]
  /** Antworten seit dem Start der App, je clientId */
  answers: Record<string, ScanResult>
}

const STORE_KEY = 'roa-scans'
const DAY_MS = 24 * 60 * 60_000
/**
 * So lange bleibt ein abgelehnter Scan höchstens stehen, denn er enthält einen Namen und den QR-Inhalt (LH-NF-04). Ein
 * wartender zählt einen Tag nach dem Scannen als abgelehnt: Dann nimmt ihn der Server nicht mehr an (scanSchema).
 */
const KEEP_MS = 2 * DAY_MS
const TIMEOUT_MS = 8_000
/** Antworten, die auch bei einem neuen Versuch gleich ausfallen */
const FINAL_STATUS = [400, 403, 404, 409]

/** Muss zweimal angewendet dasselbe ergeben wie einmal, siehe save(). */
type Change = (scans: QueuedScan[]) => QueuedScan[]

let state: ScanState = { scans: [], answers: {} }
/** Zuletzt in IndexedDB gelesener oder geschriebener Stand */
let saved: QueuedScan[] = []
/** Änderungen, die dort noch fehlen, die älteste zuerst */
let unsaved: Change[] = []
const listeners = new Set<() => void>()

const applyTo = (scans: QueuedScan[], changes: Change[]) =>
  changes
    .reduce((list, change) => change(list), scans)
    .filter(({ error, scannedAt }) => Date.now() - (error?.at ?? scannedAt + DAY_MS) < KEEP_MS)

function publish(answers = state.answers): void {
  state = { scans: applyTo(saved, unsaved), answers }
  for (const listener of listeners) listener()
}

/** Zeigt die Änderung sofort und speichert sie dann. */
function change(apply: Change, answers?: ScanState['answers']): Promise<void> {
  unsaved.push(apply)
  publish(answers)
  return save()
}

/**
 * Liest und schreibt den gespeicherten Stand in einem Schritt, damit sich mehrere Tabs nichts gegenseitig überschreiben.
 * Scheitert das, bleiben die Änderungen im Speicher der App und kommen beim nächsten Mal mit.
 */
async function save(): Promise<void> {
  let scans = saved
  let done: Change[] = []
  try {
    await update<QueuedScan[]>(STORE_KEY, (stored) => {
      done = [...unsaved]
      scans = applyTo(stored ?? [], done)
      return scans
    })
  } catch {
    return
  }
  saved = scans
  unsaved = unsaved.filter((c) => !done.includes(c))
  publish()
}

/** Liest den gespeicherten Stand, z. B. nach dem Start der App oder wenn ein anderer Tab ihn geändert hat. */
export const loadScans = save
export const queueScan = (scan: QueuedScan) =>
  change((scans) => (scans.some((s) => s.clientId === scan.clientId) ? scans : [...scans, scan]))
/** Entfernt einen abgelehnten Scan, den jemand gesehen hat. Ein wartender bleibt. */
export const dismissScan = (clientId: string) =>
  change((scans) => scans.filter((s) => s.clientId !== clientId || !s.error))
export const retryScan = (clientId: string) =>
  change((scans) => scans.map(({ error, ...s }) => (s.clientId === clientId || !error ? s : { ...s, error })))

/**
 * Hat eine Freigabe oder ein Eintrag von Hand geholfen, betrifft das alle abgelehnten Scans zu dieser Einteilung, etwa
 * wenn die Person ihren Code mehrmals gezeigt hat.
 */
const isAbout = (error: QueuedScan['error'], assignmentId: string) =>
  (error?.details as { assignmentId?: string } | undefined)?.assignmentId === assignmentId
export const dismissScansOf = (assignmentId: string) =>
  change((scans) => scans.filter((s) => !isAbout(s.error, assignmentId)))
/** Alle, denn jeder zählt mit seiner eigenen Zeit: der erste als Check-in, ein späterer vielleicht als Schichtende. */
export const retryScansOf = (assignmentId: string) =>
  change((scans) => scans.map(({ error, ...s }) => (!error || isAbout(error, assignmentId) ? s : { ...s, error })))
/** Nach dem Abmelden oder Löschen eines Kontos. Die Liste enthält Namen und QR-Inhalte. */
export const forgetScans = (accountId: string) => change((scans) => scans.filter((s) => s.accountId !== accountId), {})

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useScanState = () => useSyncExternalStore(subscribe, () => state)

export type ScanAnswer = { result: ScanResult } | { error: ApiRequestError }

/** Eigener Zeitgeber statt AbortSignal.timeout(): Das gibt es in Safari erst ab iOS 16. */
async function send(scan: QueuedScan): Promise<ScanAnswer> {
  const { clientId, accountId, areaId, qrPayload, scannedAt } = scan
  // Das Alter statt der Uhrzeit, weil die Uhr des Geräts falsch gehen kann.
  const ageSeconds = Math.max(0, Math.round((Date.now() - scannedAt) / 1000))
  const input: ScanInput = { clientId, accountId, areaId, qrPayload, ageSeconds }
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS)
  try {
    const result = await post<ScanResult | null>('/lead/scan', input, abort.signal)
    // Die Antwort kam nur zum Teil an: noch einmal fragen.
    return result ? { result } : { error: new ApiRequestError(0, 'network') }
  } catch (err) {
    return { error: err instanceof ApiRequestError ? err : new ApiRequestError(0, 'network') }
  } finally {
    clearTimeout(timer)
  }
}

let nextRun: Promise<void> | null = null

/**
 * Sendet die wartenden Scans des Kontos nacheinander, den ältesten zuerst: Der Server braucht den Check-in vor dem
 * Schichtende. Ohne brauchbare Antwort endet der Durchgang, der nächste Aufruf setzt ihn fort. Die Sperre gilt für alle
 * Tabs. `onAnswer` bekommt jeden gesendeten Scan mit der Antwort.
 */
export function sendScans(accountId: string, onAnswer: (scan: QueuedScan, answer: ScanAnswer) => void): Promise<void> {
  // Wartet schon ein Durchgang auf die Sperre, nimmt er alle neuen Scans mit.
  nextRun ??= navigator.locks.request('roa-scans', async () => {
    nextRun = null
    await loadScans()
    // Scheitert der Server an einem Scan, sollen die Scans anderer Personen trotzdem ankommen.
    const failed = new Set<string>()
    for (;;) {
      const [scan] = state.scans
        .filter((s) => s.accountId === accountId && !s.error && !failed.has(s.qrHash))
        .sort((a, b) => a.scannedAt - b.scannedAt)
      if (!scan) return
      const answer = await send(scan)
      if ('result' in answer) await settle(scan, answer.result)
      else if (FINAL_STATUS.includes(answer.error.status)) await reject(scan, answer.error)
      onAnswer(scan, answer)
      if ('result' in answer || FINAL_STATUS.includes(answer.error.status)) continue
      if (answer.error.status !== 500) return
      failed.add(scan.qrHash)
    }
  })
  return nextRun
}

const settle = ({ clientId }: QueuedScan, result: ScanResult) =>
  change((scans) => scans.filter((s) => s.clientId !== clientId), { ...state.answers, [clientId]: result })

function reject({ clientId }: QueuedScan, { code, details }: ApiRequestError): Promise<void> {
  const error = { code, details, at: Date.now() }
  // Wer den Bereich nicht mehr leitet, kann mit dem QR-Inhalt nichts mehr anfangen.
  const rest = code === 'forbidden' ? { error, qrPayload: '' } : { error }
  return change((scans) => scans.map((s) => (s.clientId === clientId ? { ...s, ...rest } : s)))
}
