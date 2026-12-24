import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDecide } from '../../api/queries'
import type { LeadAssignment, LeadShift } from '../../api/types'
import { Card, ErrorMessage } from '../../components/ui'
import { formatLongDay, formatTimeRange } from '../../lib/format'
import { SteadyButton } from './SteadyButton'

interface Request {
  shift: LeadShift
  person: LeadAssignment
}

export const openRequests = (shifts: LeadShift[]): Request[] =>
  shifts.flatMap((shift) =>
    shift.assignments.filter((a) => a.status === 'pending_approval').map((person) => ({ shift, person })),
  )

/**
 * Eintragungen, die auf Freigabe warten (LH-F-14). Was entschieden ist, bleibt an seiner Stelle stehen, bis jemand die
 * Liste schließt: Sonst rückte beim Tippen die nächste Person unter den Finger.
 */
export function Approvals({ areaId, shifts }: { areaId: number; shifts: LeadShift[] }) {
  const open = openRequests(shifts)
  const [list, setList] = useState(open)
  const added = open.filter(({ person }) => !list.some((r) => r.person.id === person.id))
  if (added.length > 0) setList([...list, ...added])
  return list.map((request) => (
    <Approval
      key={request.person.id}
      areaId={areaId}
      request={request}
      open={open.some(({ person }) => person.id === request.person.id)}
    />
  ))
}

function Approval({ areaId, request, open }: { areaId: number; request: Request; open: boolean }) {
  const { t } = useTranslation()
  const { shift, person } = request
  const decide = useDecide(areaId)
  const [decision, setDecision] = useState<boolean | null>(null)
  const send = (approve: boolean | null) =>
    decide.mutate({ id: person.id, approve }, { onSuccess: () => setDecision(approve) })
  const onReject = () => {
    if (window.confirm(t('lead.rejectConfirm', { name: person.displayName }))) send(false)
  }
  const button = (label: string, onClick: () => void, variant?: 'secondary') => (
    <SteadyButton
      key={label}
      variant={variant}
      busy={decide.isPending}
      aria-label={`${label}: ${person.displayName}`}
      onClick={onClick}
    >
      {label}
    </SteadyButton>
  )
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
      <p role="status">
        {!open &&
          !decide.isPending &&
          t(decision === null ? 'lead.settled' : decision ? 'lead.approved' : 'lead.rejected')}
      </p>
      <div className="row">
        {open && button(t('lead.approve'), () => send(true))}
        {open && button(t('lead.reject'), onReject, 'secondary')}
        {!open && decision && button(t('lead.undo'), () => send(null), 'secondary')}
      </div>
      <ErrorMessage error={decide.error} />
    </Card>
  )
}
