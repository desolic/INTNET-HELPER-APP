import { useTranslation } from 'react-i18next'
import { Alert, Page } from '../../components/ui'

// Impressum und Datenschutzhinweise liefert der Verein. Bis dahin ein deutlich markierter Platzhalter.
export function ImprintPage() {
  const { t } = useTranslation()
  return (
    <Page title={t('legal.imprintTitle')}>
      <Alert kind="warning">{t('legal.placeholder')}</Alert>
    </Page>
  )
}

export function PrivacyPage() {
  const { t } = useTranslation()
  return (
    <Page title={t('legal.privacyTitle')}>
      <Alert kind="warning">{t('legal.placeholder')}</Alert>
    </Page>
  )
}
