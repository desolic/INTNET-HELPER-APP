import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQr, useRotateQr } from '../../api/queries'
import { useToast } from '../../components/Toast'
import { Alert, Button, Card, ErrorMessage, Loading, Page } from '../../components/ui'

/** Persönlicher QR-Code (LH-F-30, LH-F-40). Bleibt im Offline-Speicher, damit er ohne Empfang angezeigt wird. */
export function QrPage() {
  const { t } = useTranslation()
  const qr = useQr()
  const rotate = useRotateQr()
  const toast = useToast()
  const [svg, setSvg] = useState<string | null>(null)

  useEffect(() => {
    if (!qr.data) return
    QRCode.toString(qr.data, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 })
      .then(setSvg)
      .catch(() => setSvg(null))
  }, [qr.data])

  if (qr.isPending && !qr.data) return <Loading />

  return (
    <Page title={t('qr.title')}>
      <p>{t('qr.intro')}</p>
      {!qr.data &&
        (qr.isError ? <ErrorMessage error={qr.error} /> : <Alert kind="warning">{t('qr.unavailable')}</Alert>)}
      {svg && (
        <div className="qr-box">
          {/* Als Bild statt als eingefügtes HTML: Das SVG kommt zwar aus der eigenen Bibliothek, so bleibt aber kein Einfallstor. */}
          <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} alt={t('qr.title')} />
        </div>
      )}
      <Card>
        <p className="small">{t('qr.offlineHint')}</p>
        <p className="small">{t('qr.brightness')}</p>
        <Button
          variant="ghost"
          busy={rotate.isPending}
          onClick={() => {
            if (window.confirm(t('qr.rotateConfirm')))
              rotate.mutate(undefined, { onSuccess: () => toast(t('qr.rotated')) })
          }}
        >
          {t('qr.rotate')}
        </Button>
        <ErrorMessage error={rotate.error} />
      </Card>
    </Page>
  )
}
