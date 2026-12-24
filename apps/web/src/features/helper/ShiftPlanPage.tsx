import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useFestival, useMe, useShifts, useSignup } from '../../api/queries'
import type { Shift } from '../../api/types'
import { useToast } from '../../components/Toast'
import { Alert, Badge, Button, Card, ErrorMessage, Field, NotLoaded, Page } from '../../components/ui'
import { dayKey, formatDateTime, formatLongDay, formatTimeRange } from '../../lib/format'

export function ShiftPlanPage() {
  const { t } = useTranslation()
  const shifts = useShifts()
  const festival = useFestival()
  const me = useMe()
  const signup = useSignup()
  const toast = useToast()
  const [day, setDay] = useState('')
  const [areaId, setAreaId] = useState('')
  const [onlyFree, setOnlyFree] = useState(false)

  const all = shifts.data ?? []
  const days = useMemo(() => [...new Set(all.map((s) => dayKey(s.startsAt)))], [all])
  const areas = useMemo(() => {
    const m = new Map<number, string>()
    for (const s of all) m.set(s.areaId, s.areaName)
    return [...m.entries()]
  }, [all])

  if (!shifts.data) return <NotLoaded query={shifts} />

  const now = Date.now()
  const visible = all.filter(
    (s) =>
      // Eintragen geht nur vor Beginn. Eine eigene Schicht bleibt bis zum Ende stehen.
      new Date(s.myStatus ? s.endsAt : s.startsAt).getTime() > now &&
      (!day || dayKey(s.startsAt) === day) &&
      (!areaId || String(s.areaId) === areaId) &&
      (!onlyFree || s.free > 0 || s.myStatus),
  )
  const groups = new Map<string, Shift[]>()
  for (const s of visible) groups.set(dayKey(s.startsAt), [...(groups.get(dayKey(s.startsAt)) ?? []), s])

  const signupOpensAt = festival.data?.signupOpensAt
  const signupClosed = signupOpensAt ? new Date(signupOpensAt).getTime() > now : false

  const onSignup = (s: Shift) =>
    signup.mutate(s.id, {
      onSuccess: (res) =>
        toast(res.assignment.status === 'pending_approval' ? t('shift.pendingToast') : t('shift.signedUpToast')),
    })

  return (
    <Page title={t('helper.tabs.plan')}>
      {signupClosed && signupOpensAt && (
        <Alert kind="info">{t('shift.signupOpensAt', { date: formatDateTime(signupOpensAt) })}</Alert>
      )}
      <Card>
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <div style={{ flex: '1 1 140px' }}>
            <Field label={t('shift.filterDay')}>
              {(p) => (
                <select {...p} value={day} onChange={(e) => setDay(e.target.value)}>
                  <option value="">{t('common.all')}</option>
                  {days.map((d) => (
                    <option key={d} value={d}>
                      {formatLongDay(`${d}T12:00:00Z`)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
          <div style={{ flex: '1 1 140px' }}>
            <Field label={t('shift.filterArea')}>
              {(p) => (
                <select {...p} value={areaId} onChange={(e) => setAreaId(e.target.value)}>
                  <option value="">{t('common.all')}</option>
                  {areas.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
        </div>
        <label className="checkbox" style={{ marginBottom: 0 }}>
          <input type="checkbox" checked={onlyFree} onChange={(e) => setOnlyFree(e.target.checked)} />
          <span>{t('shift.onlyFree')}</span>
        </label>
      </Card>
      <ErrorMessage error={signup.error} />
      {visible.length === 0 && <p className="muted">{t('shift.planEmpty')}</p>}
      {[...groups.entries()].map(([k, list]) => (
        <div key={k}>
          <h2 className="day-heading">{formatLongDay(list[0]?.startsAt ?? '')}</h2>
          {list.map((s) => (
            <Card key={s.id}>
              <div className="spread">
                <div>
                  <div className="shift-time">
                    {formatTimeRange(s.startsAt, s.endsAt)} {t('common.oClock')}
                  </div>
                  <div>
                    <strong>{s.areaName}</strong>
                    {s.title ? ` · ${s.title}` : ''}
                  </div>
                  <div className="row small muted" style={{ marginTop: 4 }}>
                    <span>{t('shift.ofCapacity', { taken: s.taken, capacity: s.capacity })}</span>
                    {s.minAge != null && <Badge>{t('shift.minAge', { minAge: s.minAge })}</Badge>}
                    {s.requiresApproval && <Badge kind="info">{t('shift.requiresApproval')}</Badge>}
                    {s.kind !== 'regular' && <Badge kind="info">{t(`shift.kind.${s.kind}`)}</Badge>}
                  </div>
                </div>
                <div>
                  {s.myStatus === 'confirmed' && <Badge kind="success">{t('shift.signedUp')}</Badge>}
                  {s.myStatus === 'pending_approval' && <Badge kind="warning">{t('shift.pending')}</Badge>}
                  {!s.myStatus && s.free === 0 && <Badge kind="danger">{t('shift.full')}</Badge>}
                  {!s.myStatus && s.free > 0 && <Badge kind="success">{t('shift.free', { count: s.free })}</Badge>}
                </div>
              </div>
              {s.notes && (
                <p className="small" style={{ marginTop: 8 }}>
                  {s.notes}
                </p>
              )}
              {!s.myStatus && s.free > 0 && (
                <div style={{ marginTop: 12 }}>
                  {me.data ? (
                    <Button
                      onClick={() => onSignup(s)}
                      disabled={signupClosed}
                      busy={signup.isPending && signup.variables === s.id}
                    >
                      {t('shift.signup')}
                    </Button>
                  ) : (
                    <p className="small muted">{t('shift.loginToSignup')}</p>
                  )}
                  {s.requiresApproval && <p className="field-hint">{t('shift.requiresApprovalHint')}</p>}
                </div>
              )}
            </Card>
          ))}
        </div>
      ))}
    </Page>
  )
}
