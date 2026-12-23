import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useDecide, useLeadArea } from '../../api/queries'
import type { Area, LeadArea, LeadAssignment, LeadShift } from '../../api/types'
import { Badge, Button, Card, ErrorMessage, NotLoaded, Page } from '../../components/ui'
import { formatLongDay, formatTime, formatTimeRange } from '../../lib/format'
import { useNow } from '../../lib/now'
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
  const pending = [...groups.now, ...groups.next, ...groups.later].flatMap((shift) =>
    shift.assignments.filter((a) => a.status === 'pending_approval').map((person) => ({ shift, person })),
  )
  const cards = (shifts: LeadShift[]) => shifts.map((s) => <ShiftCard key={s.id} area={area} shift={s} now={now} />)
  // Beide Zeilen stehen immer da: Würden sie erst bei Bedarf eingefügt, rutschte alles darunter beim Tippen weg.
  return (
    <>
      <LoadedAt area={area} now={now} />
      <Fold title={t('lead.approvals')} count={pending.length} highlight>
        {pending.map(({ shift, person }) => (
          <Approval key={person.id} areaId={area.area.id} shift={shift} person={person} />
        ))}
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

/** Uhrzeit des angezeigten Stands, hervorgehoben, wenn er nicht mehr aktuell ist. */
export function LoadedAt({ area, now }: { area: LeadArea; now: number }) {
  const { t } = useTranslation()
  const waiting = useOwnScans(area.area.id).waiting.length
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

function Approval({ areaId, shift, person }: { areaId: number; shift: LeadShift; person: LeadAssignment }) {
  const { t } = useTranslation()
  const decide = useDecide(areaId)
  const onReject = () => {
    if (window.confirm(t('lead.rejectConfirm', { name: person.displayName })))
      decide.mutate({ id: person.id, approve: false })
  }
  return (
    <Card>
      <strong>{person.displayName}</strong>
      <p>
        {formatLongDay(shift.startsAt)}, {formatTimeRange(shift.startsAt, shift.endsAt)} {t('common.oClock')}
        {shift.title && ` · ${shift.title}`}
      </p>
      {person.experience && (
        <p className="small" style={{ whiteSpace: 'pre-line' }}>
          {t('fields.experience')}: {person.experience}
        </p>
      )}
      <div className="row">
        <Button
          busy={decide.isPending}
          aria-label={`${t('lead.approve')}: ${person.displayName}`}
          onClick={() => decide.mutate({ id: person.id, approve: true })}
        >
          {t('lead.approve')}
        </Button>
        <Button
          variant="secondary"
          busy={decide.isPending}
          aria-label={`${t('lead.reject')}: ${person.displayName}`}
          onClick={onReject}
        >
          {t('lead.reject')}
        </Button>
      </div>
      <ErrorMessage error={decide.error} />
    </Card>
  )
}
