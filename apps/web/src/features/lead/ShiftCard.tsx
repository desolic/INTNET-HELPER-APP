import { useTranslation } from 'react-i18next'
import type { LeadArea, LeadShift } from '../../api/types'
import { Badge, Card } from '../../components/ui'
import { dayKey, formatLongDay, formatTimeRange } from '../../lib/format'
import { PersonRow } from './PersonRow'
import { useOwnScans } from './scans'
import { countStaff, presence } from './status'

/** Eine Schicht mit Besetzung und allen eingeteilten Personen */
export function ShiftCard({ area, shift, now }: { area: LeadArea; shift: LeadShift; now: number }) {
  const { t } = useTranslation()
  const { waiting } = useOwnScans(area.area.id)
  const { started, staff, unconfirmed } = countStaff(shift, area, now, waiting)
  const today = dayKey(shift.startsAt) === dayKey(new Date(now))
  return (
    <Card>
      <div className="spread">
        <div>
          {!today && <div className="small muted">{formatLongDay(shift.startsAt)}</div>}
          <div className="shift-time">
            {formatTimeRange(shift.startsAt, shift.endsAt)} {t('common.oClock')}
          </div>
          {shift.title}
        </div>
        <Badge kind={staff < shift.requiredCount ? 'warning' : 'success'}>
          {t(started ? 'lead.present' : 'lead.booked', { count: staff, required: shift.requiredCount })}
          {unconfirmed > 0 && `, ${t('lead.unconfirmed', { count: unconfirmed })}`}
        </Badge>
      </div>
      {shift.assignments.length === 0 && <p className="muted small">{t('lead.nobody')}</p>}
      <ul className="people">
        {shift.assignments.map((a) => (
          <PersonRow
            key={a.id}
            areaId={area.area.id}
            person={a}
            status={presence(a, shift, area, waiting)}
            // Der Server prüft beides noch einmal. Hier geht es nur darum, welche Knöpfe Sinn ergeben.
            canCheckIn={now >= Date.parse(shift.startsAt) - area.earlyMinutes * 60_000}
            over={now >= Date.parse(shift.endsAt)}
          />
        ))}
      </ul>
    </Card>
  )
}
