import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { qk, useMe } from '../../api/queries'
import { loadScans, sendScans, useScanState } from '../../api/scan-queue'
import { storeQrReader } from '../../lib/qr-reader'

const RETRY_MS = 15_000

/** Wartende und abgelehnte Scans der angemeldeten Person, `answer` ist die letzte Antwort des Servers. */
export function useOwnScans(areaId?: number) {
  const accountId = useMe().data?.id
  const { scans, answer } = useScanState()
  const own = scans.filter((s) => s.accountId === accountId && (areaId === undefined || s.areaId === areaId))
  return { waiting: own.filter((s) => !s.error), rejected: own.filter((s) => s.error), answer }
}

/**
 * Sendet wartende Scans, solange die App sichtbar ist: sofort, beim Zurückkehren und alle 15 Sekunden. Nicht nur bei
 * `navigator.onLine`: Das meldet auch dann eine Verbindung, wenn der Server nicht erreichbar ist.
 */
export function useSendScans(): void {
  const qc = useQueryClient()
  const accountId = useMe().data?.id
  const waiting = useOwnScans().waiting.length
  useEffect(() => void loadScans(), [])
  useEffect(() => {
    if (!accountId || waiting === 0) return
    const send = () => {
      if (document.visibilityState !== 'visible') return
      void sendScans(accountId, (scan, error) => {
        // Sitzung abgelaufen oder Bereich entzogen: Das Konto neu laden, wie in query-client.ts.
        if (error?.status === 401 || error?.status === 403) void qc.invalidateQueries({ queryKey: qk.me, exact: true })
        else if (error?.code !== 'network') void qc.invalidateQueries({ queryKey: qk.leadArea(scan.areaId) })
      })
    }
    send()
    const timer = setInterval(send, RETRY_MS)
    window.addEventListener('online', send)
    document.addEventListener('visibilitychange', send)
    return () => {
      clearInterval(timer)
      window.removeEventListener('online', send)
      document.removeEventListener('visibilitychange', send)
    }
  }, [qc, accountId, waiting])
}

/** Wer scannen darf, soll den Decoder schon auf dem Gerät haben, bevor der Empfang ausfällt. */
export function useStoredQrReader(): void {
  const me = useMe().data
  const canScan = Boolean(me?.isOrga || me?.leadAreaIds.length)
  useEffect(() => {
    if (canScan) storeQrReader().catch(() => undefined)
  }, [canScan])
}
