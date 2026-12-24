import type { AttendanceInput } from '@roa/shared'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useAttendance } from '../../api/queries'
import type { LeadAssignment } from '../../api/types'
import { useToast } from '../../components/Toast'
import { Badge, ErrorMessage } from '../../components/ui'
import { formatTime, telHref } from '../../lib/format'
import { SteadyButton } from './SteadyButton'
import type { Entry, Presence } from './status'

const BADGES = {
  pending: 'warning',
  expected: 'neutral',
  scanned: 'info',
  continuing: 'warning',
  unsure: 'danger',
  late: 'warning',
  missing: 'danger',
  here: 'success',
  done: 'neutral',
} as const satisfies Record<Presence, string>

const ENTRIES = {
  checkIn: { label: 'lead.checkIn', done: 'lead.entered.checkIn', input: { type: 'check_in' } },
  checkOut: { label: 'lead.checkOut', done: 'lead.entered.checkOut', input: { type: 'check_out' } },
  wasHere: { label: 'lead.wasHere', done: 'lead.entered.wasHere', input: { type: 'check_out' } },
  left: { label: 'lead.left', done: 'lead.entered.left', input: { type: 'check_out' } },
  undoCheckIn: { label: 'lead.undo', done: 'lead.entered.undo', input: { type: 'check_in', undo: true } },
  undoCheckOut: { label: 'lead.undo', done: 'lead.entered.undo', input: { type: 'check_out', undo: true } },
} as const satisfies Record<Entry, { label: string; done: string; input: AttendanceInput }>

/** Eingeteilte Person mit Stand, Telefonnummer und den Einträgen von Hand (LH-F-80, LH-F-82) */
export function PersonRow({
  areaId,
  person,
  status,
  entries,
}: {
  areaId: number
  person: LeadAssignment
  status: Presence
  entries: Entry[]
}) {
  const { t } = useTranslation()
  const attendance = useAttendance(areaId)
  const toast = useToast()
  const row = useRef<HTMLLIElement>(null)
  const { displayName, phone, checkedInAt, checkedOutAt } = person
  const time = status === 'done' ? checkedOutAt : status === 'here' ? checkedInAt : null

  // Nach einem Eintrag gibt es andere Knöpfe. Der Fokus stünde sonst wieder am Seitenanfang.
  const shown = entries.join()
  const entered = !attendance.isIdle
  useEffect(() => {
    if (shown && entered && document.activeElement === document.body) row.current?.focus({ preventScroll: true })
  }, [shown, entered])

  return (
    <li ref={row} tabIndex={-1}>
      <div className="spread wrap">
        <strong>{displayName}</strong>
        <Badge kind={BADGES[status]}>
          {t(`lead.presence.${status}`)}
          {time && ` ${formatTime(time)}`}
        </Badge>
      </div>
      <div className="person-actions">
        {phone && <a href={telHref(phone)}>{phone}</a>}
        <div className="row">
          {entries.map((entry) => {
            const { label, done, input } = ENTRIES[entry]
            const id = (entry === 'left' && person.continuingFrom) || person.id
            const onSuccess = () => toast(t(done, { name: displayName }))
            return (
              <SteadyButton
                key={entry}
                variant={label === 'lead.undo' ? 'ghost' : 'secondary'}
                busy={attendance.isPending}
                // Mit Namen, sonst liest ein Vorleseprogramm viele gleiche Knöpfe vor.
                aria-label={`${t(label)}: ${displayName}`}
                onClick={() => attendance.mutate({ id, ...input }, { onSuccess })}
              >
                {t(label)}
              </SteadyButton>
            )
          })}
        </div>
      </div>
      <ErrorMessage error={attendance.error} />
    </li>
  )
}
