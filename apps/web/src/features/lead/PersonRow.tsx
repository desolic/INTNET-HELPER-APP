import type { AttendanceInput } from '@roa/shared'
import { useTranslation } from 'react-i18next'
import { useAttendance } from '../../api/queries'
import type { LeadAssignment } from '../../api/types'
import { Badge, Button, ErrorMessage } from '../../components/ui'
import { formatTime } from '../../lib/format'
import type { Presence } from './status'

const BADGES = {
  pending: 'warning',
  expected: 'neutral',
  scanned: 'info',
  continuing: 'warning',
  late: 'warning',
  missing: 'danger',
  here: 'success',
  done: 'neutral',
} as const satisfies Record<Presence, string>

/** Eingeteilte Person mit Stand, Telefonnummer und den Einträgen von Hand (LH-F-80, LH-F-82) */
export function PersonRow({
  areaId,
  person,
  status,
  canCheckIn,
  over,
}: {
  areaId: number
  person: LeadAssignment
  status: Presence
  canCheckIn: boolean
  over: boolean
}) {
  const { t } = useTranslation()
  const attendance = useAttendance(areaId)
  const { id, displayName, checkedInAt, checkedOutAt } = person
  const time = checkedOutAt ?? checkedInAt
  const button = (label: string, input: AttendanceInput) => (
    <Button
      variant={input.undo ? 'ghost' : 'secondary'}
      busy={attendance.isPending}
      // Mit Namen, sonst liest ein Vorleseprogramm viele gleiche Knöpfe vor.
      aria-label={`${label}: ${displayName}`}
      onClick={() => attendance.mutate({ id, ...input })}
    >
      {label}
    </Button>
  )
  const actions = () => {
    if (status === 'pending') return null
    if (checkedOutAt) return button(t('lead.undo'), { type: 'check_out', undo: true })
    if (checkedInAt) {
      return (
        <>
          {button(t('lead.undo'), { type: 'check_in', undo: true })}
          {button(t('lead.checkOut'), { type: 'check_out' })}
        </>
      )
    }
    // Nach der Schicht trägt ein Schritt die ganze Schicht nach.
    if (over) return button(t('lead.wasHere'), { type: 'check_out' })
    return canCheckIn && button(t('lead.checkIn'), { type: 'check_in' })
  }
  return (
    <li>
      <div className="spread">
        <strong>{displayName}</strong>
        <Badge kind={BADGES[status]}>
          {t(`lead.presence.${status}`)}
          {time && ` ${formatTime(time)}`}
        </Badge>
      </div>
      <div className="person-actions">
        {person.phone && <PhoneLink phone={person.phone} />}
        <div className="row">{actions()}</div>
      </div>
      <ErrorMessage error={attendance.error} />
    </li>
  )
}

function PhoneLink({ phone }: { phone: string }) {
  return <a href={`tel:${phone.replace(/[^+\d]/g, '')}`}>{phone}</a>
}
