import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useFestival, useMe, useMyShifts } from '../../api/queries'
import { Card, Loading, NotLoaded } from '../../components/ui'
import { formatDate, formatLongDay, formatTimeRange } from '../../lib/format'
import { RejectedScans } from '../lead/RejectedScans'

export function HomePage() {
  const { t } = useTranslation()
  const festival = useFestival()
  const me = useMe()
  const myShifts = useMyShifts(Boolean(me.data))
  const next = me.data
    ? myShifts.data?.find((a) => !a.checkedOutAt && new Date(a.shift.endsAt).getTime() > Date.now())
    : undefined

  if (festival.isPending && !festival.isPaused) return <Loading />
  return (
    <section className="page">
      <h1>{festival.data?.name ?? t('home.welcome')}</h1>
      {festival.data && (
        <p className="muted">
          {t('home.dates', { from: formatDate(festival.data.startsOn), to: formatDate(festival.data.endsOn) })}
        </p>
      )}
      {festival.data === null && <p className="muted">{t('home.noFestival')}</p>}
      {festival.data === undefined && <NotLoaded query={festival} />}

      <RejectedScans />
      {next && (
        <Card>
          <h2>{t('shift.next')}</h2>
          <p>
            <strong>{formatLongDay(next.shift.startsAt)}</strong>,{' '}
            {formatTimeRange(next.shift.startsAt, next.shift.endsAt)} {t('common.oClock')} · {next.shift.areaName}
          </p>
          <Link to="/helfer">{t('helper.tabs.myShifts')}</Link>
        </Card>
      )}

      {me.data && me.data.leadAreaIds.length > 0 && (
        <Card>
          <h2>{t('nav.lead')}</h2>
          <div className="row">
            {me.data.leadAreaIds.length === 1 && (
              <Link className="btn btn-primary" to={`/bereich/${me.data.leadAreaIds[0]}/scannen`}>
                {t('lead.scan.open')}
              </Link>
            )}
            <Link className="btn btn-secondary" to="/bereich">
              {t('lead.overview')}
            </Link>
          </div>
        </Card>
      )}

      <Card>
        <ul className="link-list">
          <li>
            <Link to="/programm">{t('nav.program')} ›</Link>
          </li>
          <li>
            <Link to="/lageplan">{t('nav.map')} ›</Link>
          </li>
          <li>
            <Link to="/bars">{t('nav.bars')} ›</Link>
          </li>
          <li>
            <Link to="/news">{t('nav.news')} ›</Link>
          </li>
          <li>
            <Link to="/infos">{t('nav.info')} ›</Link>
          </li>
        </ul>
      </Card>

      {!me.data && (
        <Card>
          <h2>{t('home.helperTeaser')}</h2>
          <p>{t('home.helperTeaserText')}</p>
          <Link className="btn btn-primary" to="/helfer">
            {t('home.helperTeaserButton')}
          </Link>
        </Card>
      )}
    </section>
  )
}
