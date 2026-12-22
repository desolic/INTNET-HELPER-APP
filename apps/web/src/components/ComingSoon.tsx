import { useTranslation } from 'react-i18next'
import { Card, Page } from './ui'

/** Platzhalter für Bereiche, die noch umgesetzt werden. */
export function ComingSoon({ title }: { title: string }) {
  const { t } = useTranslation()
  return (
    <Page title={title}>
      <Card>
        <p className="muted">{t('app.comingSoon')}</p>
      </Card>
    </Page>
  )
}
