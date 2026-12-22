import { PASSWORD_MIN_LENGTH } from '@roa/shared'
import { useMutation } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { post } from '../../api/client'
import { Alert, Button, Card, ErrorMessage, Field, Page } from '../../components/ui'

export function ForgotPasswordPage() {
  const { t } = useTranslation()
  const [email, setEmail] = useState('')
  const request = useMutation({ mutationFn: () => post<void>('/auth/password-reset/request', { email }) })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    request.mutate()
  }
  return (
    <Page title={t('auth.forgotTitle')}>
      <Card>
        {request.isSuccess ? (
          <Alert kind="success">{t('auth.forgotSent')}</Alert>
        ) : (
          <form onSubmit={submit} noValidate>
            <p>{t('auth.forgotIntro')}</p>
            <ErrorMessage error={request.error} />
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
            <Button type="submit" className="btn-block" busy={request.isPending}>
              {t('auth.forgotSubmit')}
            </Button>
          </form>
        )}
      </Card>
      <p className="small">
        <Link to="/anmelden">{t('auth.toLogin')}</Link>
      </p>
    </Page>
  )
}

export function ResetPasswordPage() {
  const { t } = useTranslation()
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const [password, setPassword] = useState('')
  const confirm = useMutation({ mutationFn: () => post<void>('/auth/password-reset/confirm', { token, password }) })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    confirm.mutate()
  }
  return (
    <Page title={t('auth.resetTitle')}>
      <Card>
        {!token ? (
          <Alert kind="error">{t('auth.resetMissingToken')}</Alert>
        ) : confirm.isSuccess ? (
          <>
            <Alert kind="success">{t('auth.resetDone')}</Alert>
            <Link className="btn btn-primary btn-block" to="/anmelden">
              {t('auth.toLogin')}
            </Link>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            <ErrorMessage error={confirm.error} />
            <Field label={t('fields.newPassword')} hint={t('fields.passwordHint', { min: PASSWORD_MIN_LENGTH })}>
              {(p) => (
                <input
                  {...p}
                  type="password"
                  autoComplete="new-password"
                  minLength={PASSWORD_MIN_LENGTH}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              )}
            </Field>
            <Button type="submit" className="btn-block" busy={confirm.isPending}>
              {t('auth.resetSubmit')}
            </Button>
          </form>
        )}
      </Card>
    </Page>
  )
}
