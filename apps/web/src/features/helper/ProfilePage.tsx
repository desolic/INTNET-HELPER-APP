import {
  AVAILABILITY_KINDS,
  NOTIFY_EMAIL_MODES,
  type NotifyEmailMode,
  PASSWORD_MIN_LENGTH,
  TSHIRT_SIZES,
} from '@roa/shared'
import { type FormEvent, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import {
  useAreas,
  useAvailability,
  useChangePassword,
  useDeleteAccount,
  useFestival,
  useLogout,
  useMe,
  usePreferences,
  useSaveAvailability,
  useSavePreferences,
  useSendTestNotification,
  useUpdateProfile,
} from '../../api/queries'
import type { AvailabilitySlot, Me, TestNotificationResult } from '../../api/types'
import { useToast } from '../../components/Toast'
import { Alert, Button, Card, ErrorMessage, Field, Loading, NotLoaded, Page } from '../../components/ui'
import { formatLongDay, formatTimeRange, zonedToIso } from '../../lib/format'
import { otherPushDevices, usePush } from '../../pwa/push'
import { useOwnScans } from '../lead/scans'

export function ProfilePage() {
  const { t } = useTranslation()
  const me = useMe({ alwaysFresh: true })
  if (!me.data) return <Loading />
  return (
    <Page title={t('profile.title')}>
      <ProfileForm me={me.data} />
      <NotificationsCard me={me.data} />
      <PreferencesCard />
      <AvailabilityCard />
      <PasswordCard />
      <PrivacyCard />
    </Page>
  )
}

/** Entwurf ohne das, was unverändert gespeichert wurde. Was während des Speicherns dazukam, bleibt stehen. */
function withoutSaved<T>(draft: Record<string, T>, saved: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(draft).filter(([key, value]) => saved[key] !== value))
}

/**
 * Entwurf nach einer Eingabe. Steht damit wieder der gespeicherte Wert da (`undone`), fällt der Eintrag weg. Sonst gälte er
 * nach dem nächsten Laden als Änderung und überschriebe, was ein anderes Gerät inzwischen gespeichert hat.
 * Läuft gerade ein Speichern, zählt auch der alte Wert als neue Eingabe: Der Server kann den anderen schon haben.
 */
function withEntry<T>(draft: Record<string, T>, key: string, value: T, undone: boolean): Record<string, T> {
  const { [key]: _previous, ...rest } = draft
  return undone ? rest : { ...rest, [key]: value }
}

function ProfileForm({ me }: { me: Me }) {
  const { t } = useTranslation()
  const update = useUpdateProfile()
  const toast = useToast()
  const saved = {
    displayName: me.displayName,
    phone: me.phone,
    tshirtSize: me.tshirtSize,
    birthYear: String(me.birthYear),
    experience: me.experience ?? '',
  }
  // Nur die hier geänderten Felder halten und senden. Alle anderen zeigen das Konto, wie es der Server zuletzt
  // geliefert hat. Sonst schriebe das Formular einen alten Stand aus dem Offline-Speicher zurück.
  const [draft, setDraft] = useState<Partial<typeof saved>>({})
  const form = { ...saved, ...draft }
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setDraft(withEntry(draft, k, e.target.value, e.target.value === saved[k] && !update.isPending))
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const { birthYear, ...rest } = draft
    update.mutate(birthYear === undefined ? rest : { ...rest, birthYear: Number(birthYear) }, {
      onSuccess: () => {
        setDraft((now) => withoutSaved(now, draft))
        toast(t('common.saved'))
      },
    })
  }
  return (
    <Card>
      <h2>{t('profile.dataTitle')}</h2>
      <p className="small muted">{me.email}</p>
      <form onSubmit={submit} noValidate>
        <Field label={t('fields.displayName')}>
          {(p) => <input {...p} autoComplete="name" value={form.displayName} onChange={set('displayName')} />}
        </Field>
        <Field label={t('fields.phone')} hint={t('fields.phoneHint')}>
          {(p) => <input {...p} type="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} />}
        </Field>
        <Field label={t('fields.birthYear')} hint={t('fields.birthYearHint')}>
          {(p) => <input {...p} type="number" inputMode="numeric" value={form.birthYear} onChange={set('birthYear')} />}
        </Field>
        <Field label={t('fields.tshirtSize')}>
          {(p) => (
            <select {...p} value={form.tshirtSize} onChange={set('tshirtSize')}>
              {TSHIRT_SIZES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          )}
        </Field>
        <Field label={`${t('fields.experience')} (${t('common.optional')})`} hint={t('fields.experienceHint')}>
          {(p) => <textarea {...p} value={form.experience} onChange={set('experience')} maxLength={2000} />}
        </Field>
        <ErrorMessage error={update.error} />
        <Button type="submit" busy={update.isPending}>
          {t('common.save')}
        </Button>
      </form>
    </Card>
  )
}

/** Wie Schicht-Infos ankommen (LH-F-50, LH-F-52), mit Test, ob sie ankommen. */
function NotificationsCard({ me }: { me: Me }) {
  const { t } = useTranslation()
  const update = useUpdateProfile()
  const test = useSendTestNotification()
  const toast = useToast()
  // Auswahl sofort zeigen und speichern. Scheitert das Speichern, springt sie auf den gespeicherten Wert zurück.
  const [selected, setSelected] = useState<NotifyEmailMode>(me.notifyEmail)
  useEffect(() => setSelected(me.notifyEmail), [me.notifyEmail])
  const choose = (mode: NotifyEmailMode) => {
    setSelected(mode)
    update.mutate(
      { notifyEmail: mode },
      { onSuccess: () => toast(t('common.saved')), onError: () => setSelected(me.notifyEmail) },
    )
  }
  return (
    <Card>
      <h2>{t('profile.notifyTitle')}</h2>
      <p className="small">{t('profile.notifyIntro', { email: me.email })}</p>
      <PushSection me={me} />
      <fieldset className="choices">
        <legend className="field-label">{t('profile.notifyEmailLabel')}</legend>
        {NOTIFY_EMAIL_MODES.map((mode) => (
          <label key={mode} className="choice">
            <input
              type="radio"
              name="notifyEmail"
              value={mode}
              checked={selected === mode}
              onChange={() => choose(mode)}
            />
            <span>{t(`profile.notifyEmail.${mode}`)}</span>
          </label>
        ))}
      </fieldset>
      <ErrorMessage error={update.error} />
      {test.data && (
        <Alert kind={testAlertKind(test.data)}>
          {t(`profile.notifyTestResult.${testMessageKey(test.data)}`, { email: me.email })}
        </Alert>
      )}
      <ErrorMessage error={test.error} />
      <Button variant="secondary" busy={test.isPending} onClick={() => test.mutate()}>
        {t('profile.notifyTest')}
      </Button>
    </Card>
  )
}

/** Push auf diesem Gerät ein- und ausschalten (LH-F-50). Auf iOS nur in der Web-App vom Home-Bildschirm. */
function PushSection({ me }: { me: Me }) {
  const { t } = useTranslation()
  const push = usePush(me.id)
  const otherDevices = otherPushDevices(push.state, me.pushDeviceCount)
  return (
    <div className="stack" data-testid="push-section">
      <h3 className="field-label">{t('profile.push.title')}</h3>
      {push.state === 'checking' && !push.error && <p className="small">{t('profile.push.checking')}</p>}
      {push.state === 'not-configured' && <Alert kind="info">{t('profile.push.notConfigured')}</Alert>}
      {push.state === 'needs-install' && <Alert kind="info">{t('profile.push.needsInstall')}</Alert>}
      {push.state === 'unsupported' && <Alert kind="info">{t('profile.push.unsupported')}</Alert>}
      {push.state === 'denied' && <Alert kind="warning">{t('profile.push.denied')}</Alert>}
      {push.state === 'active' && <Alert kind="success">{t('profile.push.active')}</Alert>}
      {push.state === 'inactive' && <p className="small">{t('profile.push.inactive')}</p>}
      {push.state === 'unknown' && <Alert kind="warning">{t('profile.push.unknown')}</Alert>}
      {push.notAllowed && <Alert kind="warning">{t('profile.push.notAllowed')}</Alert>}
      <ErrorMessage error={push.error} />
      {push.state === 'inactive' && (
        <Button busy={push.busy} onClick={push.enable}>
          {t('profile.push.enable')}
        </Button>
      )}
      {push.state === 'active' && (
        <Button variant="secondary" busy={push.busy} onClick={push.disable}>
          {t('profile.push.disable')}
        </Button>
      )}
      {push.state === 'unknown' && (
        <Button variant="secondary" busy={push.busy} onClick={push.retry}>
          {t('common.retry')}
        </Button>
      )}
      {otherDevices !== null && otherDevices > 0 && (
        <p className="small">{t('profile.push.otherDevices', { count: otherDevices })}</p>
      )}
    </div>
  )
}

function testAlertKind(r: TestNotificationResult): 'success' | 'warning' | 'error' | 'info' {
  if (r.email === 'failed') return 'error'
  if (r.email === 'retry') return 'warning'
  if (r.email === 'pending') return 'info'
  return 'success'
}

/** Welcher Text zum Ergebnis der Test-Benachrichtigung passt */
function testMessageKey(
  r: TestNotificationResult,
): 'failed' | 'retry' | 'push' | 'pushPending' | 'pushAndEmail' | 'email' {
  if (r.email === 'failed') return 'failed'
  if (r.email === 'retry') return 'retry'
  if (r.push === 'sent') {
    if (r.email === 'pending') return 'pushPending'
    return r.email === 'sent' ? 'pushAndEmail' : 'push'
  }
  return 'email'
}

/** Rechnet die hier geänderten Bereiche (an- oder abgewählt) in die gespeicherten ein. */
function applyPreferences(saved: number[], draft: Record<string, boolean>): number[] {
  const added = Object.keys(draft).map(Number)
  return [...saved.filter((id) => draft[id] ?? true), ...added.filter((id) => draft[id] && !saved.includes(id))]
}

/** Wunschbereiche. Wie ProfileForm hält die Karte nur die hier geänderten, alles andere kommt aus `prefs`. */
function PreferencesCard() {
  const { t } = useTranslation()
  const areas = useAreas()
  const prefs = usePreferences()
  const save = useSavePreferences()
  const toast = useToast()
  const [draft, setDraft] = useState<Record<string, boolean>>({})
  if (areas.data?.length === 0) return null
  const saved = prefs.data
  // Ohne gespeicherten Stand sähe es so aus, als wäre nichts ausgewählt.
  if (!areas.data || !saved) {
    return (
      <Card>
        <h2>{t('profile.preferencesTitle')}</h2>
        <NotLoaded query={areas.data ? prefs : areas} />
      </Card>
    )
  }
  const current = applyPreferences(saved, draft)
  const dirty = Object.entries(draft).some(([id, on]) => on !== saved.includes(Number(id)))
  const toggle = (id: number) => {
    const on = !current.includes(id)
    setDraft(withEntry(draft, String(id), on, on === saved.includes(id) && !save.isPending))
  }
  return (
    <Card>
      <h2>{t('profile.preferencesTitle')}</h2>
      <p className="field-hint" style={{ marginBottom: 10 }}>
        {t('fields.preferredAreasHint')}
      </p>
      <div className="chips" style={{ marginBottom: 12 }}>
        {areas.data.map((a) => (
          <button
            key={a.id}
            type="button"
            className="chip"
            aria-pressed={current.includes(a.id)}
            onClick={() => toggle(a.id)}
          >
            {a.name}
          </button>
        ))}
      </div>
      <ErrorMessage error={save.error} />
      <Button
        disabled={!dirty}
        busy={save.isPending}
        onClick={() =>
          save.mutate((latest) => applyPreferences(latest, draft), {
            onSuccess: () => {
              setDraft((now) => withoutSaved(now, draft))
              toast(t('common.saved'))
            },
          })
        }
      >
        {t('common.save')}
      </Button>
    </Card>
  )
}

/** Tage, die für Verfügbarkeiten angeboten werden: zwei Tage vor bis zwei Tage nach dem Festival (Auf- und Abbau). */
function festivalDays(startsOn: string, endsOn: string): string[] {
  const out: string[] = []
  const start = new Date(`${startsOn}T12:00:00Z`)
  start.setUTCDate(start.getUTCDate() - 2)
  const end = new Date(`${endsOn}T12:00:00Z`)
  end.setUTCDate(end.getUTCDate() + 2)
  for (let d = start; d <= end; d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10))
  return out
}

const slotKey = (slot: AvailabilitySlot) => [slot.kind, Date.parse(slot.startsAt), Date.parse(slot.endsAt)].join('/')

type AvailabilityChanges = Record<string, AvailabilitySlot | null>

/** Rechnet die Änderungen (neue Zeiten, null für entfernte) in die gespeicherten Zeiten ein. */
function applyAvailability(saved: AvailabilitySlot[], changes: AvailabilityChanges): AvailabilitySlot[] {
  const byKey = Object.fromEntries(saved.map((slot) => [slotKey(slot), slot]))
  return Object.values({ ...byKey, ...changes })
    .filter((slot) => slot !== null)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
}

/** Verfügbarkeit. Wie bei den Wunschbereichen hält die Karte nur die Änderungen. */
function AvailabilityCard() {
  const { t } = useTranslation()
  const festival = useFestival()
  const availability = useAvailability()
  const save = useSaveAvailability()
  const toast = useToast()
  const [changes, setChanges] = useState<AvailabilityChanges>({})
  const [draft, setDraft] = useState({
    kind: 'festival' as AvailabilitySlot['kind'],
    day: '',
    from: '10:00',
    to: '18:00',
  })
  const [draftError, setDraftError] = useState(false)

  if (festival.data === null) return null
  if (!festival.data || !availability.data) {
    return (
      <Card>
        <h2>{t('profile.availabilityTitle')}</h2>
        <NotLoaded query={festival.data ? availability : festival} />
      </Card>
    )
  }
  const saved = availability.data.map(slotKey)
  const slots = applyAvailability(availability.data, changes)
  const dirty = Object.entries(changes).some(([key, slot]) => saved.includes(key) !== (slot !== null))
  const days = festivalDays(festival.data.startsOn, festival.data.endsOn)
  const day = draft.day || days[2] || days[0] || ''

  const change = (key: string, slot: AvailabilitySlot | null) =>
    setChanges(withEntry(changes, key, slot, (slot !== null) === saved.includes(key) && !save.isPending))
  const add = () => {
    if (!draft.from || draft.to <= draft.from) {
      setDraftError(true)
      return
    }
    setDraftError(false)
    const slot = { kind: draft.kind, startsAt: zonedToIso(day, draft.from), endsAt: zonedToIso(day, draft.to) }
    change(slotKey(slot), slot)
  }
  const remove = (slot: AvailabilitySlot) => change(slotKey(slot), null)

  return (
    <Card>
      <h2>{t('profile.availabilityTitle')}</h2>
      <p className="small">{t('profile.availabilityIntro')}</p>
      {slots.length === 0 ? (
        <p className="muted small">{t('profile.availabilityEmpty')}</p>
      ) : (
        <ul className="link-list" style={{ marginBottom: 12 }}>
          {slots.map((s) => (
            <li key={slotKey(s)} className="spread" style={{ padding: '8px 0', alignItems: 'center' }}>
              <span>
                <strong>{t(`profile.availabilityKind.${s.kind}`)}</strong>: {formatLongDay(s.startsAt)},{' '}
                {formatTimeRange(s.startsAt, s.endsAt)} {t('common.oClock')}
              </span>
              <Button variant="ghost" onClick={() => remove(s)} aria-label={t('common.remove')}>
                {t('common.remove')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <div style={{ flex: '1 1 120px' }}>
          <Field label={t('profile.availabilityKindLabel')}>
            {(p) => (
              <select
                {...p}
                value={draft.kind}
                onChange={(e) => setDraft({ ...draft, kind: e.target.value as AvailabilitySlot['kind'] })}
              >
                {AVAILABILITY_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`profile.availabilityKind.${k}`)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <div style={{ flex: '1 1 160px' }}>
          <Field label={t('profile.availabilityDay')}>
            {(p) => (
              <select {...p} value={day} onChange={(e) => setDraft({ ...draft, day: e.target.value })}>
                {days.map((d) => (
                  <option key={d} value={d}>
                    {formatLongDay(`${d}T12:00:00Z`)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <div style={{ flex: '1 1 90px' }}>
          <Field label={t('profile.availabilityFrom')}>
            {(p) => (
              <input
                {...p}
                type="time"
                value={draft.from}
                onChange={(e) => setDraft({ ...draft, from: e.target.value })}
              />
            )}
          </Field>
        </div>
        <div style={{ flex: '1 1 90px' }}>
          <Field label={t('profile.availabilityTo')}>
            {(p) => (
              <input {...p} type="time" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
            )}
          </Field>
        </div>
      </div>
      {draftError && <Alert kind="error">{t('profile.availabilityInvalid')}</Alert>}
      <div className="row">
        <Button variant="secondary" onClick={add}>
          {t('common.add')}
        </Button>
        <Button
          disabled={!dirty}
          busy={save.isPending}
          onClick={() =>
            save.mutate((latest) => applyAvailability(latest, changes), {
              onSuccess: () => {
                setChanges((now) => withoutSaved(now, changes))
                toast(t('common.saved'))
              },
            })
          }
        >
          {t('common.save')}
        </Button>
      </div>
      <ErrorMessage error={save.error} />
    </Card>
  )
}

function PasswordCard() {
  const { t } = useTranslation()
  const change = useChangePassword()
  const [form, setForm] = useState({ currentPassword: '', newPassword: '' })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    change.mutate(form, { onSuccess: () => setForm({ currentPassword: '', newPassword: '' }) })
  }
  return (
    <Card>
      <h2>{t('profile.passwordTitle')}</h2>
      {change.isSuccess && <Alert kind="success">{t('profile.passwordChanged')}</Alert>}
      <form onSubmit={submit} noValidate>
        <Field label={t('fields.currentPassword')}>
          {(p) => (
            <input
              {...p}
              type="password"
              autoComplete="current-password"
              value={form.currentPassword}
              onChange={(e) => setForm({ ...form, currentPassword: e.target.value })}
            />
          )}
        </Field>
        <Field label={t('fields.newPassword')} hint={t('fields.passwordHint', { min: PASSWORD_MIN_LENGTH })}>
          {(p) => (
            <input
              {...p}
              type="password"
              autoComplete="new-password"
              minLength={PASSWORD_MIN_LENGTH}
              value={form.newPassword}
              onChange={(e) => setForm({ ...form, newPassword: e.target.value })}
            />
          )}
        </Field>
        <ErrorMessage error={change.error} />
        <Button type="submit" variant="secondary" busy={change.isPending}>
          {t('common.save')}
        </Button>
      </form>
    </Card>
  )
}

function PrivacyCard() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const logout = useLogout()
  const remove = useDeleteAccount()
  const waitingScans = useOwnScans().waiting
  const toast = useToast()
  const [password, setPassword] = useState('')
  const [open, setOpen] = useState(false)
  // Erst weiterleiten, wenn der Server das Abmelden bzw. Löschen bestätigt hat. Bei einem Fehler bleibt das Profil mit
  // einer Meldung stehen. Über das Promise, damit das Weitere nicht davon abhängt, ob diese Karte noch angezeigt wird.
  const doLogout = () => {
    const waiting = waitingScans.length
    if (waiting > 0 && !window.confirm(t('auth.logoutWithScans', { count: waiting }))) return
    logout.mutateAsync().then(
      () => navigate('/'),
      () => undefined,
    )
  }
  const doRemove = () => {
    remove.mutateAsync(password).then(
      () => {
        toast(t('profile.deleted'))
        navigate('/')
      },
      () => undefined,
    )
  }
  return (
    <Card>
      <h2>{t('profile.privacyTitle')}</h2>
      <div className="stack">
        <a className="btn btn-secondary" href="/api/me/export" download="meine-daten.json">
          {t('profile.export')}
        </a>
        {logout.isError && <Alert kind="error">{t('auth.logoutFailed')}</Alert>}
        <Button variant="secondary" busy={logout.isPending} onClick={doLogout}>
          {t('auth.logout')}
        </Button>
        {!open ? (
          <Button variant="ghost" onClick={() => setOpen(true)}>
            {t('profile.deleteTitle')}
          </Button>
        ) : (
          <div>
            <h3>{t('profile.deleteTitle')}</h3>
            <p className="small">{t('profile.deleteIntro')}</p>
            <Field label={t('fields.password')}>
              {(p) => (
                <input
                  {...p}
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              )}
            </Field>
            <ErrorMessage error={remove.error} />
            <div className="row">
              <Button variant="danger" disabled={!password} busy={remove.isPending} onClick={doRemove}>
                {t('profile.deleteConfirm')}
              </Button>
              <Button variant="ghost" onClick={() => setOpen(false)}>
                {t('common.cancel')}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Card>
  )
}
