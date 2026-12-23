import { useTranslation } from 'react-i18next'
import { dismissScan, type QueuedScan, retryScan } from '../../api/scan-queue'
import { Button } from '../../components/ui'
import { formatTime } from '../../lib/format'
import { useScanErrorText } from './scan-text'
import { useOwnScans } from './scans'

/** Scans, die der Server erst später bekommen und abgelehnt hat. `except` zeigt der Scanner gerade selbst an. */
export function RejectedScans({ areaId, except }: { areaId: number; except?: string }) {
  const rejected = useOwnScans(areaId).rejected.filter((s) => s.clientId !== except)
  return rejected.map((scan) => <RejectedScan key={scan.clientId} scan={scan} />)
}

function RejectedScan({ scan }: { scan: QueuedScan }) {
  const { t } = useTranslation()
  const { name, text } = useScanErrorText()(scan)
  return (
    <div className="alert alert-error" role="alert">
      <strong>{t('lead.scan.rejected', { name, time: formatTime(new Date(scan.scannedAt)) })}</strong>
      <p>{text}</p>
      <div className="row">
        <Button variant="secondary" onClick={() => void retryScan(scan.clientId)}>
          {t('lead.scan.resend')}
        </Button>
        <Button variant="ghost" onClick={() => void dismissScan(scan.clientId)}>
          {t('lead.scan.dismiss')}
        </Button>
      </div>
    </div>
  )
}
