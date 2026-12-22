import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useLogin } from '../../api/queries'
import { Button, Card, ErrorMessage, Field, Page } from '../../components/ui'
import { safeInternalPath } from '../../lib/safe-path'

export function LoginPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const login = useLogin()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  const submit = (e: FormEvent) => {
    e.preventDefault()
    // Als Rücksprungziel nur Pfade dieser App zulassen.
    const next = safeInternalPath(params.get('next'), window.location.origin)
    login.mutate({ email, password }, { onSuccess: () => navigate(next, { replace: true }) })
  }

  return (
    <Page title={t('auth.loginTitle')}>
      <Card>
        <p>{t('auth.loginIntro')}</p>
        <form onSubmit={submit} noValidate>
          <ErrorMessage error={login.error} />
          <Field label={t('fields.email')}>
            {(p) => (
              <input
                {...p}
                type="email"
                autoComplete="email"
                inputMode="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            )}
          </Field>
          <Field label={t('fields.password')}>
            {(p) => (
              <input
                {...p}
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            )}
          </Field>
          <Button type="submit" className="btn-block" busy={login.isPending}>
            {t('auth.loginSubmit')}
          </Button>
        </form>
        <p className="small" style={{ marginTop: 12 }}>
          <Link to="/passwort-vergessen">{t('auth.forgot')}</Link>
        </p>
      </Card>
      <Card>
        <p>{t('auth.noAccount')}</p>
        <Link className="btn btn-secondary btn-block" to="/registrieren">
          {t('auth.toRegister')}
        </Link>
      </Card>
    </Page>
  )
}
