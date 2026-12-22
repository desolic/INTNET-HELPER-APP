import { useTranslation } from 'react-i18next'
import { ComingSoon } from '../../components/ComingSoon'

// Platzhalter: Orga-Verwaltung wird in einem eigenen Arbeitsschritt umgesetzt.
export function OrgaPage() {
  return <ComingSoon title={useTranslation().t('nav.orga')} />
}
