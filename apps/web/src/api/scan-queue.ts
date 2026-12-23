import type { ScanInput } from '@roa/shared'
import { update } from 'idb-keyval'
import { useSyncExternalStore } from 'react'
import { ApiRequestError, post } from './client'
import type { ScanResult } from './types'

/**
 * Warteschlange für Scans der Bereichsleitung (LH-NF-02). Jeder Scan liegt zuerst in IndexedDB und verschwindet dort
 * erst, wenn der Server geantwortet hat. Ohne Verbindung geht er raus, sobald die App offen ist und den Server erreicht:
 * Im Hintergrund senden kann das iPhone nicht. Einen doppelt gesendeten Scan zählt der Server nur einmal (clientId).
 */
export interface QueuedScan extends Omit<ScanInput, 'ageSeconds'> {
  /** SHA-256 von qrPayload, zum Vergleich mit den eingeteilten Personen */
  qrHash: string
  /** Name laut geladener Übersicht, null, wenn die Person dort nicht steht */
  displayName: string | null
  /** Zeitpunkt nach der Uhr des Geräts, in Millisekunden */
  scannedAt: number
  /** Der Server hat den Scan abgelehnt. Er bleibt stehen, bis ihn jemand gesehen hat. */
  error?: { code: string; details?: unknown }
}

interface ScanState {
  /** Wartende und abgelehnte Scans aller Konten auf diesem Gerät */
  scans: QueuedScan[]
  /** Letzte Antwort des Servers */
  answer: { clientId: string; result: ScanResult } | null
}

const STORE_KEY = 'roa-scans'
/** Der Server nimmt Scans bis zu einem Tag an (scanSchema). Danach bleibt ein Tag, um den Hinweis dazu zu sehen. */
const KEEP_MS = 2 * 24 * 60 * 60_000
const TIMEOUT_MS = 8_000
/** Antworten, die auch bei einem neuen Versuch gleich ausfallen. Alle anderen Fehler halten die Warteschlange an. */
const FINAL_STATUS = [400, 403, 404, 409]

let state: ScanState = { scans: [], answer: null }
const listeners = new Set<() => void>()

/** Ändert die gespeicherte Liste in einem Schritt, damit sich mehrere Tabs nichts gegenseitig überschreiben. */
async function change(apply: (scans: QueuedScan[]) => QueuedScan[], answer = state.answer): Promise<void> {
  let scans = state.scans
  const next = (stored: QueuedScan[]) => {
    scans = apply(stored).filter((s) => Date.now() - s.scannedAt < KEEP_MS)
    return scans
  }
  try {
    await update<QueuedScan[]>(STORE_KEY, (stored) => next(stored ?? []))
  } catch {
    // IndexedDB nicht verfügbar: Dann bleiben die Scans nur, solange die App offen ist.
    next(state.scans)
  }
  state = { scans, answer }
  for (const listener of listeners) listener()
}

/** Liest den gespeicherten Stand, z. B. nach dem Start der App oder wenn ein anderer Tab ihn geändert hat. */
export const loadScans = () => change((scans) => scans)
export const queueScan = (scan: QueuedScan) => change((scans) => [...scans, scan])
/** Entfernt einen abgelehnten Scan, den jemand gesehen hat. Ein wartender bleibt. */
export const dismissScan = (clientId: string) =>
  change((scans) => scans.filter((s) => s.clientId !== clientId || !s.error))
export const retryScan = (clientId: string) =>
  change((scans) => scans.map(({ error, ...s }) => (s.clientId === clientId || !error ? s : { ...s, error })))
/** Nach dem Abmelden oder Löschen eines Kontos. Die Liste enthält Namen und QR-Inhalte. */
export const forgetScans = (accountId: string) => change((scans) => scans.filter((s) => s.accountId !== accountId))

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useScanState = () => useSyncExternalStore(subscribe, () => state)

let nextRun: Promise<void> | null = null

/**
 * Sendet die wartenden Scans des Kontos nacheinander, den ältesten zuerst: Der Server braucht den Check-in vor dem
 * Schichtende. Ohne Antwort endet der Durchgang, der nächste Aufruf setzt ihn fort. Die Sperre gilt für alle Tabs.
 * `onAnswer` bekommt jeden gesendeten Scan und den Fehler, falls es einen gab.
 */
export function sendScans(
  accountId: string,
  onAnswer: (scan: QueuedScan, error?: ApiRequestError) => void,
): Promise<void> {
  // Wartet schon ein Durchgang auf die Sperre, nimmt er alle neuen Scans mit.
  nextRun ??= navigator.locks.request('roa-scans', async () => {
    nextRun = null
    await loadScans()
    for (;;) {
      const [scan] = state.scans
        .filter((s) => s.accountId === accountId && !s.error)
        .toSorted((a, b) => a.scannedAt - b.scannedAt)
      if (!scan) return
      const { clientId, areaId, qrPayload, scannedAt } = scan
      // Das Alter statt der Uhrzeit, weil die Uhr des Geräts falsch gehen kann.
      const ageSeconds = Math.max(0, Math.round((Date.now() - scannedAt) / 1000))
      const input: ScanInput = { clientId, accountId, areaId, qrPayload, ageSeconds }
      try {
        const result = await post<ScanResult>('/lead/scan', input, AbortSignal.timeout(TIMEOUT_MS))
        await change((scans) => scans.filter((s) => s.clientId !== clientId), { clientId, result })
        onAnswer(scan)
      } catch (err) {
        const error = err instanceof ApiRequestError ? err : new ApiRequestError(0, 'network')
        const final = FINAL_STATUS.includes(error.status)
        if (final) {
          const { code, details } = error
          await change((scans) => scans.map((s) => (s.clientId === clientId ? { ...s, error: { code, details } } : s)))
        }
        onAnswer(scan, error)
        if (!final) return
      }
    }
  })
  return nextRun
}
