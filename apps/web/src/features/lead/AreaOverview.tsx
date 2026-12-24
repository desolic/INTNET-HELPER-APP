import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useLeadArea } from '../../api/queries'
import type { Area, LeadArea, LeadShift } from '../../api/types'
import { Badge, NotLoaded, Page } from '../../components/ui'
import { formatTime } from '../../lib/format'
import { useNow } from '../../lib/now'
import { Approvals, openRequests } from './Approvals'
import { RejectedScans } from './RejectedScans'
import { ShiftCard } from './ShiftCard'
import { useOwnScans } from './scans'
import { groupShifts } from './status'

/** Älter als das ist der angezeigte Stand nicht mehr aktuell: Die Seite lädt sonst alle 30 Sekunden nach. */
const STALE_MS = 2 * 60_000

/** Aktuelle Zeit nach der Uhr des Servers, damit eine falsch gestellte Uhr am Handy nichts verschiebt. */
export function useServerNow(query: { data?: LeadArea; dataUpdatedAt: number }): number {
  const now = useNow()
  return query.data ? Date.parse(query.data.now) + Math.max(0, now - query.dataUpdatedAt) : now
}

/** Übersicht eines Bereichs: Freigaben, Besetzung, Check-ins und Telefonnummern (LH-F-80, LH-F-81) */
export function AreaOverview({ area, showAll }: { area: Area; showAll: boolean }) {
  const { t } = useTranslation()
  const query = useLeadArea(area.id)
  const now = useServerNow(query)
  const data = query.data
  return (
    <Page title={area.name}>
      <div className="stack" style={{ marginBottom: 16 }}>
        <Link className="btn btn-primary btn-big" to={`/bereich/${area.id}/scannen`}>
          {t('lead.scan.open')}
        </Link>
        {showAll && <Link to="/bereich">{t('lead.otherArea')}</Link>}
      </div>
      <RejectedScans areaId={area.id} />
      {data ? <Shifts area={data} now={now} /> : <NotLoaded query={query} />}
    </Page>
  )
}

function Shifts({ area, now }: { area: LeadArea; now: number }) {
  const { t } = useTranslation()
  const groups = groupShifts(area.shifts, now)
  const cards = (shifts: LeadShift[]) => shifts.map((s) => <ShiftCard key={s.id} area={area} shift={s} now={now} />)
  // Beide Zeilen stehen immer da: Würden sie erst bei Bedarf eingefügt, rutschte alles darunter beim Tippen weg.
  // Vergessene Freigaben lassen sich auch nach der Schicht nachholen.
  return (
    <>
      <LoadedAt area={area} now={now} />
      <Fold title={t('lead.approvals')} count={openRequests(area.shifts).length} highlight>
        <Approvals areaId={area.area.id} shifts={area.shifts} />
      </Fold>
      <h2>{t('lead.now')}</h2>
      {groups.now.length > 0 ? cards(groups.now) : <p className="muted">{t('lead.noShiftNow')}</p>}
      {groups.next.length > 0 && (
        <>
          <h2>{t('lead.next')}</h2>
          {cards(groups.next)}
        </>
      )}
      <Fold title={t('lead.later')} count={groups.later.length}>
        {cards(groups.later)}
      </Fold>
      <Fold title={t('shift.past')} count={groups.past.length}>
        {cards(groups.past)}
      </Fold>
    </>
  )
}

/** So lange darf ein Scan unterwegs sein, bevor die Seite das erwähnt. Bei gutem Empfang spränge sie sonst jedes Mal. */
const SENDING_MS = 1_500

/** Uhrzeit des angezeigten Stands, hervorgehoben, wenn er nicht mehr aktuell ist. */
export function LoadedAt({ area, now }: { area: LeadArea; now: number }) {
  const { t } = useTranslation()
  const count = useOwnScans(area.area.id).waiting.length
  const [slow, setSlow] = useState(false)
  const sending = count > 0
  useEffect(() => {
    if (!sending) return
    const timer = setTimeout(() => setSlow(true), SENDING_MS)
    return () => {
      clearTimeout(timer)
      setSlow(false)
    }
  }, [sending])
  const waiting = slow ? count : 0
  const stale = now - Date.parse(area.now) > STALE_MS
  return (
    <p className={`loaded-at ${stale || waiting > 0 ? 'stale' : ''}`}>
      {t(stale ? 'lead.stale' : 'lead.loadedAt', { time: formatTime(area.now) })}
      {waiting > 0 && ` ${t('lead.scan.waiting', { count: waiting })}`}
    </p>
  )
}

function Fold({
  title,
  count,
  highlight,
  children,
}: {
  title: string
  count: number
  highlight?: boolean
  children: ReactNode
}) {
  // Inhalt erst beim Aufklappen aufbauen: Ein Bereich kann Dutzende Schichten mit vielen Personen haben.
  const [open, setOpen] = useState(false)
  return (
    <details className="fold" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        {title} <Badge kind={highlight && count > 0 ? 'warning' : 'neutral'}>{count}</Badge>
      </summary>
      {open && children}
    </details>
  )
}
