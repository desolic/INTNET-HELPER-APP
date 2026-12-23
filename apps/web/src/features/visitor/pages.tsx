import { useTranslation } from 'react-i18next'
import { ComingSoon } from '../../components/ComingSoon'

// Platzhalter: Programm, Lageplan, Bars, Infos und News werden in einem eigenen Arbeitsschritt umgesetzt.
export function ProgramPage() {
  return <ComingSoon title={useTranslation().t('nav.program')} />
}
export function MapPage() {
  return <ComingSoon title={useTranslation().t('nav.map')} />
}
export function BarsPage() {
  return <ComingSoon title={useTranslation().t('nav.bars')} />
}
export function InfoPage() {
  return <ComingSoon title={useTranslation().t('nav.info')} />
}
export function NewsPage() {
  return <ComingSoon title={useTranslation().t('nav.news')} />
}
