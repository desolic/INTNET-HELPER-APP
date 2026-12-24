import { useTranslation } from 'react-i18next'
import type { LeadArea, LeadShift } from '../../api/types'
import { Badge, Card } from '../../components/ui'
import { dayKey, formatLongDay, formatTimeRange } from '../../lib/format'
import { PersonRow } from './PersonRow'
import { useOwnScans } from './scans'
import { countStaff, possibleEntries, presence } from './status'

/** Eine Schicht mit Besetzung und allen eingeteilten Personen */
export function ShiftCard({ area, shift, now }: { area: LeadArea; shift: LeadShift; now: number }) {
  const { t } = useTranslation()
  const { waiting } = useOwnScans(area.area.id)
  const { phase, staff, unconfirmed } = countStaff(shift, area, now, waiting)
  const today = dayKey(shift.startsAt) === dayKey(new Date(now))
  return (
    <Card>
      <div className="spread wrap">
        <div>
          {!today && <div className="small muted">{formatLongDay(shift.startsAt)}</div>}
          <div className="shift-time">
            {formatTimeRange(shift.startsAt, shift.endsAt)} {t('common.oClock')}
          </div>
          {shift.title}
        </div>
        <Badge kind={staff < shift.requiredCount ? 'warning' : 'success'}>
          {t(`lead.${phase}`, { count: staff, required: shift.requiredCount })}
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
            entries={possibleEntries(a, shift, now)}
          />
        ))}
      </ul>
    </Card>
  )
}
