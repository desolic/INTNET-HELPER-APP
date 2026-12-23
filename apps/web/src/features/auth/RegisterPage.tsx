import { PASSWORD_MIN_LENGTH, TSHIRT_SIZES } from '@roa/shared'
import { type FormEvent, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { useAreas, useRegister } from '../../api/queries'
import { Button, Card, ErrorMessage, Field, fieldError, NotLoaded, Page } from '../../components/ui'

const thisYear = new Date().getFullYear()

export function RegisterPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const register = useRegister()
  const areas = useAreas()
  const [form, setForm] = useState({
    email: '',
    password: '',
    displayName: '',
    phone: '',
    tshirtSize: 'M',
    birthYear: '',
    experience: '',
    acceptPrivacy: false,
  })
  const [preferred, setPreferred] = useState<number[]>([])
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value })
  const err = (f: string) => (fieldError(register.error, f) ? t('errors.validation_failed') : null)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    register.mutate(
      {
        ...form,
        birthYear: Number(form.birthYear),
        preferredAreaIds: preferred,
      },
      { onSuccess: () => navigate('/helfer', { replace: true }) },
    )
  }

  const toggleArea = (id: number) => setPreferred((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))

  return (
    <Page title={t('auth.registerTitle')}>
      <p>{t('auth.registerIntro')}</p>
      <form onSubmit={submit} noValidate>
        <Card>
          <Field label={t('fields.displayName')} hint={t('fields.displayNameHint')} error={err('displayName')}>
            {(p) => (
              <input {...p} autoComplete="name" required value={form.displayName} onChange={set('displayName')} />
            )}
          </Field>
          <Field label={t('fields.email')} error={err('email')}>
            {(p) => (
              <input
                {...p}
                type="email"
                autoComplete="email"
                inputMode="email"
                required
                value={form.email}
                onChange={set('email')}
              />
            )}
          </Field>
          <Field
            label={t('fields.password')}
            hint={t('fields.passwordHint', { min: PASSWORD_MIN_LENGTH })}
            error={err('password')}
          >
            {(p) => (
              <input
                {...p}
                type="password"
                autoComplete="new-password"
                minLength={PASSWORD_MIN_LENGTH}
                required
                value={form.password}
                onChange={set('password')}
              />
            )}
          </Field>
          <Field label={t('fields.phone')} hint={t('fields.phoneHint')} error={err('phone')}>
            {(p) => (
              <input
                {...p}
                type="tel"
                autoComplete="tel"
                inputMode="tel"
                required
                value={form.phone}
                onChange={set('phone')}
              />
            )}
          </Field>
          <Field label={t('fields.birthYear')} hint={t('fields.birthYearHint')} error={err('birthYear')}>
            {(p) => (
              <input
                {...p}
                type="number"
                inputMode="numeric"
                min={thisYear - 100}
                max={thisYear - 10}
                required
                value={form.birthYear}
                onChange={set('birthYear')}
              />
            )}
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
        </Card>

        {!areas.data && (
          <Card>
            <h2>{t('fields.preferredAreas')}</h2>
            <NotLoaded query={areas} />
          </Card>
        )}
        {areas.data && areas.data.length > 0 && (
          <Card>
            <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
              <legend style={{ fontWeight: 600, marginBottom: 4 }}>{t('fields.preferredAreas')}</legend>
              <p className="field-hint" style={{ marginBottom: 10 }}>
                {t('fields.preferredAreasHint')}
              </p>
              <div className="chips">
                {areas.data.map((a) => (
                  <label key={a.id} className="chip">
                    <input type="checkbox" checked={preferred.includes(a.id)} onChange={() => toggleArea(a.id)} />
                    {a.name}
                  </label>
                ))}
              </div>
            </fieldset>
          </Card>
        )}

        <Card>
          <Field label={`${t('fields.experience')} (${t('common.optional')})`} hint={t('fields.experienceHint')}>
            {(p) => <textarea {...p} value={form.experience} onChange={set('experience')} maxLength={2000} />}
          </Field>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={form.acceptPrivacy}
              onChange={(e) => setForm({ ...form, acceptPrivacy: e.target.checked })}
              required
            />
            <span>
              <Trans
                i18nKey="fields.acceptPrivacy"
                components={{ privacy: <Link to="/datenschutz" target="_blank" rel="noopener" /> }}
              />
            </span>
          </label>
          <ErrorMessage error={register.error} />
          <Button type="submit" className="btn-block" busy={register.isPending} disabled={!form.acceptPrivacy}>
            {t('auth.registerSubmit')}
          </Button>
        </Card>
      </form>
      <p className="small">
        {t('auth.haveAccount')} <Link to="/anmelden">{t('auth.toLogin')}</Link>
      </p>
    </Page>
  )
}
