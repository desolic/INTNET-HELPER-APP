import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { changeAssignment, fetchAreas, fetchLeadArea, qk, useMe } from '../../api/queries'
import { loadScans, sendScans, useScanState } from '../../api/scan-queue'
import { storeQrReader } from '../../lib/qr-reader'

const RETRY_MS = 15_000
/** So oft prüft die App, ob zum Scannen noch etwas fehlt. */
const PREPARE_MS = 60_000
/** Bei kurzen Aussetzern der Verbindung nicht jedes Mal alles neu laden. */
const FRESH_MS = 5 * 60_000

/** Wartende und abgelehnte Scans der angemeldeten Person, `answers` sind die Antworten je Scan. */
export function useOwnScans(areaId?: number) {
  const accountId = useMe().data?.id
  const { scans, answers } = useScanState()
  const own = scans.filter((s) => s.accountId === accountId && (areaId === undefined || s.areaId === areaId))
  return { waiting: own.filter((s) => !s.error), rejected: own.filter((s) => s.error), answers }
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
      void sendScans(accountId, ({ areaId }, answer) => {
        if ('result' in answer) {
          const { id, checkedInAt, checkedOutAt } = answer.result.assignment
          changeAssignment(qc, areaId, id, { checkedInAt, checkedOutAt })
        } else if (answer.error.code === 'network') return
        // Sitzung abgelaufen oder Bereich entzogen: Das Konto neu laden, wie in query-client.ts.
        else if (answer.error.status === 401 || answer.error.status === 403)
          return void qc.invalidateQueries({ queryKey: qk.me, exact: true })
        void qc.invalidateQueries({ queryKey: qk.leadArea(areaId) })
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

/**
 * Wer scannen darf, soll alles dafür auf dem Gerät haben, bevor der Empfang ausfällt: den Decoder, die Liste der Bereiche
 * und die Übersicht der eigenen, aus der die Namen kommen. Die Orga leitet meist keinen Bereich selbst. Für sie lädt die
 * App nicht vorsorglich die Daten aller Bereiche.
 */
export function usePreparedScanner(): void {
  const qc = useQueryClient()
  const me = useMe().data
  const areaIds = me?.leadAreaIds
  const canScan = Boolean(me?.isOrga || areaIds?.length)
  useEffect(() => {
    if (!canScan) return
    const prepare = () => {
      storeQrReader().catch(() => undefined)
      void qc.prefetchQuery({ queryKey: qk.areas, queryFn: fetchAreas, staleTime: FRESH_MS })
      for (const id of areaIds ?? [])
        void qc.prefetchQuery({ queryKey: qk.leadArea(id), queryFn: () => fetchLeadArea(id), staleTime: FRESH_MS })
    }
    prepare()
    // Der erste Versuch kann auch scheitern, ohne dass das Gerät danach „online“ meldet.
    const timer = setInterval(prepare, PREPARE_MS)
    window.addEventListener('online', prepare)
    return () => {
      clearInterval(timer)
      window.removeEventListener('online', prepare)
    }
  }, [qc, canScan, areaIds])
}
