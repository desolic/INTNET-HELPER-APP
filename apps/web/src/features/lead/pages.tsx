import { useTranslation } from 'react-i18next'
import { ComingSoon } from '../../components/ComingSoon'

// Platzhalter: Bereichsleitung (Übersicht, Freigaben, QR-Scan) wird in einem eigenen Arbeitsschritt umgesetzt.
export function LeadPage() {
  return <ComingSoon title={useTranslation().t('nav.lead')} />
}
