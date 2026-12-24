import { type ComponentProps, type ReactNode, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiRequestError } from '../api/client'

export function Page({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="page">
      <header className="page-header">
        <h1>{title}</h1>
        {actions}
      </header>
      {children}
    </section>
  )
}

export function Card({ children, className = '', ...rest }: ComponentProps<'div'>) {
  return (
    <div className={`card ${className}`} {...rest}>
      {children}
    </div>
  )
}

type ButtonProps = ComponentProps<'button'> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; busy?: boolean }

/**
 * `busy` sperrt den Knopf, solange etwas läuft. Mit `aria-disabled` statt `disabled`, sonst verlöre er den Fokus, und die
 * Bedienung per Tastatur begänne wieder am Seitenanfang.
 */
export function Button({ variant = 'primary', busy, children, className = '', onClick, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      className={`btn btn-${variant} ${className}`}
      aria-busy={busy || undefined}
      aria-disabled={busy || undefined}
      // Verhindert auch das Absenden eines Formulars, selbst mit der Eingabetaste in einem Feld.
      onClick={busy ? (event) => event.preventDefault() : onClick}
      {...rest}
    >
      {children}
    </button>
  )
}

interface FieldProps {
  label: string
  hint?: string
  error?: string | null
  children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode
}

/** Beschriftetes Eingabefeld mit Hinweis und Fehlermeldung, barrierearm verknüpft. */
export function Field({ label, hint, error, children }: FieldProps) {
  const id = useId()
  const hintId = hint ? `${id}-hint` : undefined
  const errId = error ? `${id}-err` : undefined
  const describedBy = [hintId, errId].filter(Boolean).join(' ') || undefined
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {hint && (
        <p id={hintId} className="field-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errId} className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

export function Alert({
  kind = 'info',
  children,
}: {
  kind?: 'info' | 'success' | 'error' | 'warning'
  children: ReactNode
}) {
  return (
    <div className={`alert alert-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  )
}

export function Badge({
  kind = 'neutral',
  children,
}: {
  kind?: 'neutral' | 'success' | 'warning' | 'danger' | 'info'
  children: ReactNode
}) {
  return <span className={`badge badge-${kind}`}>{children}</span>
}

export function Loading() {
  const { t } = useTranslation()
  return (
    <p className="loading" aria-live="polite">
      {t('app.loading')}
    </p>
  )
}

/** Übersetzt einen API-Fehler in einen verständlichen Text. */
export function useErrorText() {
  const { t } = useTranslation()
  return (err: unknown): string | null => {
    if (!err) return null
    if (err instanceof ApiRequestError) {
      const key = `errors.${err.code}` as const
      const details = (err.details ?? {}) as Record<string, unknown>
      const text = t(key as 'errors.unknown', { ...details, defaultValue: '' })
      return text || t('errors.unknown')
    }
    return t('errors.unknown')
  }
}

export function ErrorMessage({ error }: { error: unknown }) {
  const text = useErrorText()(error)
  if (!text) return null
  return <Alert kind="error">{text}</Alert>
}

/**
 * Anzeige, solange Daten vom Server fehlen: Laden, oder nach einem Fehler die Meldung mit einem Knopf zum Wiederholen.
 * Ohne Verbindung wartet die Abfrage (isPaused) und lädt danach von selbst weiter. Ein Knopf bewirkte dann nichts.
 */
export function NotLoaded({
  query,
}: {
  query: { isPaused: boolean; isError: boolean; error: unknown; refetch: () => unknown }
}) {
  const { t } = useTranslation()
  if (query.isPaused) return <Alert kind="warning">{t('app.waitsForConnection')}</Alert>
  if (!query.isError) return <Loading />
  return (
    <>
      <ErrorMessage error={query.error} />
      <Button variant="secondary" onClick={() => void query.refetch()}>
        {t('common.retry')}
      </Button>
    </>
  )
}

/** Feldfehler aus einer Validierungsantwort des Servers für ein bestimmtes Feld. */
export function fieldError(err: unknown, field: string): boolean {
  if (!(err instanceof ApiRequestError) || err.code !== 'validation_failed') return false
  const fields = (err.details as { fields?: { path: string }[] } | undefined)?.fields ?? []
  return fields.some((f) => f.path === field || f.path.startsWith(`${field}.`))
}
