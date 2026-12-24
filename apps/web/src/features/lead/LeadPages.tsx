import { useTranslation } from 'react-i18next'
import { Link, Navigate, Outlet, useParams } from 'react-router'
import { useAreas, useMe } from '../../api/queries'
import type { Area } from '../../api/types'
import { Alert, Card, NotLoaded, Page } from '../../components/ui'
import { RequireAccount } from '../helper/HelperLayout'
import { NotFoundPage } from '../NotFoundPage'
import { AreaOverview } from './AreaOverview'
import { RejectedScans } from './RejectedScans'
import { ScanPage } from './ScanPage'

/** Rahmen der Ansicht für Bereichsleitungen (LH-F-80 bis LH-F-82) */
export function LeadLayout() {
  const { t } = useTranslation()
  return <RequireAccount title={t('nav.lead')}>{() => <Outlet />}</RequireAccount>
}

/** Bereiche, die die Person leitet. Die Orga sieht alle (LH-NF-06). */
function useLeadAreas() {
  const me = useMe().data
  const areas = useAreas()
  const own = areas.data?.filter((a) => me?.isOrga || me?.leadAreaIds.includes(a.id))
  return { query: areas, own }
}

/** Auswahl des Bereichs. Mit nur einem Bereich geht es direkt weiter. */
export function LeadIndexPage() {
  const { t } = useTranslation()
  const { query, own } = useLeadAreas()
  if (own?.length === 1) return <Navigate to={`/bereich/${own[0]?.id}`} replace />
  return (
    <Page title={t('nav.lead')}>
      <RejectedScans />
      {!own && <NotLoaded query={query} />}
      {own?.length === 0 && <Alert>{t('lead.noArea')}</Alert>}
      {own && own.length > 0 && (
        <Card>
          <ul className="link-list">
            {own.map((a) => (
              <li key={a.id}>
                <Link to={`/bereich/${a.id}`}>
                  {a.name} <span aria-hidden="true">›</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Page>
  )
}

export const LeadAreaPage = () => <LeadArea show={(area, several) => <AreaOverview area={area} showAll={several} />} />
export const LeadScanPage = () => <LeadArea show={(area) => <ScanPage area={area} />} />

/** Bereich aus der Adresse, nur wenn die Person ihn leitet */
function LeadArea({ show }: { show: (area: Area, several: boolean) => React.ReactNode }) {
  const { t } = useTranslation()
  const { query, own } = useLeadAreas()
  const areaId = Number(useParams().areaId)
  if (!own) {
    return (
      <Page title={t('nav.lead')}>
        <NotLoaded query={query} />
      </Page>
    )
  }
  const area = own.find((a) => a.id === areaId)
  return area ? show(area, own.length > 1) : <NotFoundPage />
}
