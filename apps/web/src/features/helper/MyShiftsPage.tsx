import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useCancelAssignment, useMyShifts } from '../../api/queries'
import type { MyAssignment } from '../../api/types'
import { useToast } from '../../components/Toast'
import { Badge, Button, Card, ErrorMessage, Loading, Page } from '../../components/ui'
import { dayKey, formatLongDay, formatTime, formatTimeRange } from '../../lib/format'

function groupByDay(items: MyAssignment[]) {
  const groups = new Map<string, MyAssignment[]>()
  for (const a of items) {
    const k = dayKey(a.shift.startsAt)
    groups.set(k, [...(groups.get(k) ?? []), a])
  }
  return [...groups.values()]
}

export function MyShiftsPage() {
  const { t } = useTranslation()
  const shifts = useMyShifts()
  const cancel = useCancelAssignment()
  const toast = useToast()
  if (shifts.isPending) return <Loading />
  if (shifts.isError && !shifts.data) return <ErrorMessage error={shifts.error} />
  const now = Date.now()
  const upcoming = (shifts.data ?? []).filter((a) => new Date(a.shift.endsAt).getTime() > now)
  const past = (shifts.data ?? []).filter((a) => new Date(a.shift.endsAt).getTime() <= now)

  const onCancel = (a: MyAssignment) => {
    if (!window.confirm(t('shift.cancelConfirm'))) return
    cancel.mutate(a.id, { onSuccess: () => toast(t('shift.cancelled')) })
  }

  return (
    <Page title={t('helper.tabs.myShifts')}>
      <ErrorMessage error={cancel.error} />
      {upcoming.length === 0 && (
        <Card>
          <p>{t('shift.noShifts')}</p>
          <Link className="btn btn-primary" to="/helfer/schichten">
            {t('shift.toPlan')}
          </Link>
        </Card>
      )}
      {groupByDay(upcoming).map((group) => (
        <div key={group[0]?.shift.startsAt}>
          <h2 className="day-heading">{formatLongDay(group[0]?.shift.startsAt ?? '')}</h2>
          {group.map((a) => (
            <Card key={a.id}>
              <div className="spread">
                <div>
                  <div className="shift-time">
                    {formatTimeRange(a.shift.startsAt, a.shift.endsAt)} {t('common.oClock')}
                  </div>
                  <div>
                    <strong>{a.shift.areaName}</strong>
                    {a.shift.title ? ` · ${a.shift.title}` : ''}
                  </div>
                </div>
                <div className="stack" style={{ justifyItems: 'end', gap: 4 }}>
                  {a.status === 'pending_approval' ? (
                    <Badge kind="warning">{t('shift.pending')}</Badge>
                  ) : (
                    <Badge kind="success">{t('shift.signedUp')}</Badge>
                  )}
                  {a.shift.kind !== 'regular' && <Badge kind="info">{t(`shift.kind.${a.shift.kind}`)}</Badge>}
                </div>
              </div>
              <dl className="meta">
                {a.shift.meetingPoint && (
                  <>
                    <dt>{t('shift.meetingPoint')}</dt>
                    <dd>{a.shift.meetingPoint}</dd>
                  </>
                )}
                {a.shift.contactInfo && (
                  <>
                    <dt>{t('shift.contact')}</dt>
                    <dd>{a.shift.contactInfo}</dd>
                  </>
                )}
                {a.shift.notes && (
                  <>
                    <dt>{t('shift.notes')}</dt>
                    <dd>{a.shift.notes}</dd>
                  </>
                )}
              </dl>
              {a.checkedInAt ? (
                <p className="small muted" style={{ marginTop: 8 }}>
                  {t('shift.checkedIn', { time: formatTime(a.checkedInAt) })}
                </p>
              ) : (
                <div className="row" style={{ marginTop: 12 }}>
                  <Button
                    variant="secondary"
                    onClick={() => onCancel(a)}
                    busy={cancel.isPending && cancel.variables === a.id}
                  >
                    {t('shift.cancel')}
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      ))}
      {past.length > 0 && (
        <details>
          <summary className="muted">
            {t('shift.past')} ({past.length})
          </summary>
          {past.map((a) => (
            <Card key={a.id}>
              <div className="spread">
                <span>
                  {formatLongDay(a.shift.startsAt)}, {formatTimeRange(a.shift.startsAt, a.shift.endsAt)} ·{' '}
                  {a.shift.areaName}
                </span>
                {a.checkedOutAt && <Badge kind="success">{t('shift.checkedOut')}</Badge>}
              </div>
            </Card>
          ))}
        </details>
      )}
    </Page>
  )
}
