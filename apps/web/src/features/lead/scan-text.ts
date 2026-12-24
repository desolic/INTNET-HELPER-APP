import { useTranslation } from 'react-i18next'
import { ApiRequestError } from '../../api/client'
import type { QueuedScan } from '../../api/scan-queue'
import { useErrorText } from '../../components/ui'
import { formatDay, formatTimeRange } from '../../lib/format'

/** Einzelheiten, die der Server zu einem abgelehnten Scan mitschickt (modules/lead/routes.ts) */
interface ScanErrorDetails {
  displayName?: string
  /** Schicht, die der Scan meint, und deren Zeiten */
  assignmentId?: string
  startsAt?: string
  endsAt?: string
  next?: { areaName: string; startsAt: string; endsAt: string } | null
}

export interface Refusal {
  name: string
  /** Grund */
  text: string
  /** Was sich mit einem Tippen beheben lässt, und bei welcher Einteilung */
  remedy: { kind: 'approve' | 'wasHere'; assignmentId: string } | null
}

/** Name und Grund zu einem abgelehnten Scan */
export function useRefusal() {
  const { t } = useTranslation()
  const errorText = useErrorText()
  return ({ displayName, error }: QueuedScan): Refusal => {
    const code = error?.code ?? 'unknown'
    const details = (error?.details ?? {}) as ScanErrorDetails
    const { assignmentId, startsAt, endsAt, next } = details
    const name = details.displayName ?? displayName ?? t('lead.scan.unknownPerson')
    if ((code === 'not_checked_in' || code === 'assignment_not_approved') && assignmentId && startsAt && endsAt) {
      const text = t(`lead.scan.refused.${code}`, { shift: formatTimeRange(startsAt, endsAt) })
      return { name, text, remedy: { kind: code === 'not_checked_in' ? 'wasHere' : 'approve', assignmentId } }
    }
    if (code === 'no_matching_assignment' && next) {
      const time = `${formatDay(next.startsAt)}, ${formatTimeRange(next.startsAt, next.endsAt)}`
      return { name, text: t('lead.scan.nextShift', { area: next.areaName, time }), remedy: null }
    }
    // Das Schema weist nur Scans zurück, die älter als einen Tag sind: Alles andere baut die App selbst.
    if (code === 'validation_failed') return { name, text: t('lead.scan.tooOld'), remedy: null }
    return { name, text: errorText(new ApiRequestError(0, code, details)) ?? '', remedy: null }
  }
}
