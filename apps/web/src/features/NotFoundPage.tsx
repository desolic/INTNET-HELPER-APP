import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Card, Page } from '../components/ui'

export function NotFoundPage() {
  const { t } = useTranslation()
  return (
    <Page title={t('app.notFound')}>
      <Card>
        <Link to="/">{t('app.backHome')}</Link>
      </Card>
    </Page>
  )
}
