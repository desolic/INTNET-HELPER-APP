import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useAttendance, useDecide, useMe } from '../../api/queries'
import { dismissScan, dismissScansOf, type QueuedScan, retryScan, retryScansOf } from '../../api/scan-queue'
import { ErrorMessage } from '../../components/ui'
import { formatTime } from '../../lib/format'
import { SteadyButton } from './SteadyButton'
import { useRefusal } from './scan-text'
import { useOwnScans } from './scans'

/**
 * Scans, die der Server erst später bekommen und abgelehnt hat. Ohne `areaId` die aus allen Bereichen, auch aus solchen,
 * die die Person nicht mehr leitet. `except` zeigt der Scanner gerade selbst an.
 */
export function RejectedScans({ areaId, except }: { areaId?: number; except?: string }) {
  const rejected = useOwnScans(areaId).rejected.filter((s) => s.clientId !== except)
  return rejected.map((scan, index) => (
    <RejectedScan key={scan.clientId} scan={scan} index={index} linked={areaId === undefined} />
  ))
}

function RejectedScan({ scan, index, linked }: { scan: QueuedScan; index: number; linked: boolean }) {
  const { t } = useTranslation()
  const { areaId, clientId } = scan
  const { name, text, remedy } = useRefusal()(scan)
  const me = useMe().data
  const attendance = useAttendance(areaId)
  const decide = useDecide(areaId)
  const busy = attendance.isPending || decide.isPending
  // Mit mutateAsync geht es auch weiter, wenn die Person die Seite inzwischen verlassen hat.
  const fix = async () => {
    if (!remedy) return retryScan(clientId)
    const { kind, assignmentId: id } = remedy
    if (kind === 'approve') {
      await decide.mutateAsync({ id, approve: true })
      return retryScansOf(id)
    }
    await attendance.mutateAsync({ id, type: 'check_out' })
    return dismissScansOf(id)
  }
  return (
    <div className="alert alert-error" role="alert">
      <strong>{t('lead.scan.rejected', { name, time: formatTime(new Date(scan.scannedAt)) })}</strong>
      <p>{text}</p>
      <div className="row">
        {/*
          Ein neuer Versuch hilft nicht, wenn der Scan zu alt oder der Bereich entzogen ist (dann fehlt der QR-Inhalt,
          siehe scan-queue.ts). Rückt die Meldung auf, bekommen die Knöpfe einen neuen `key`, siehe SteadyButton.
        */}
        {scan.qrPayload && scan.error?.code !== 'validation_failed' && (
          <SteadyButton
            key={`fix${index}`}
            variant="secondary"
            busy={busy}
            onClick={() => void fix().catch(() => undefined)}
          >
            {t(remedy ? `lead.${remedy.kind}` : 'lead.scan.resend')}
          </SteadyButton>
        )}
        <SteadyButton key={`done${index}`} variant="ghost" busy={busy} onClick={() => void dismissScan(clientId)}>
          {t('lead.scan.dismiss')}
        </SteadyButton>
        {linked && (me?.isOrga || me?.leadAreaIds.includes(areaId)) && (
          <Link to={`/bereich/${areaId}`}>{t('lead.scan.toArea')}</Link>
        )}
      </div>
      <ErrorMessage error={attendance.error ?? decide.error} />
    </div>
  )
}
