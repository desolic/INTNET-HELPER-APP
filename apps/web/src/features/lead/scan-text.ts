import { useTranslation } from 'react-i18next'
import { ApiRequestError } from '../../api/client'
import type { QueuedScan } from '../../api/scan-queue'
import { useErrorText } from '../../components/ui'
import { formatDay, formatTimeRange } from '../../lib/format'

/** Einzelheiten, die der Server zu einem abgelehnten Scan mitschickt (modules/lead/routes.ts) */
export interface ScanErrorDetails {
  displayName?: string
  assignmentId?: string
  next?: { areaName: string; startsAt: string; endsAt: string } | null
}

/** Name und Grund zu einem abgelehnten Scan */
export function useScanErrorText() {
  const { t } = useTranslation()
  const errorText = useErrorText()
  return ({ displayName, error }: QueuedScan): { name: string; text: string } => {
    const details = (error?.details ?? {}) as ScanErrorDetails
    const name = details.displayName ?? displayName ?? t('lead.scan.unknownPerson')
    const { next } = details
    if (error?.code === 'no_matching_assignment' && next) {
      const time = `${formatDay(next.startsAt)}, ${formatTimeRange(next.startsAt, next.endsAt)}`
      return { name, text: t('lead.scan.nextShift', { area: next.areaName, time }) }
    }
    // Das Schema weist nur Scans zurück, die älter als einen Tag sind: Alles andere baut die App selbst.
    if (error?.code === 'validation_failed') return { name, text: t('lead.scan.tooOld') }
    return { name, text: errorText(new ApiRequestError(0, error?.code ?? 'unknown', details)) ?? '' }
  }
}
