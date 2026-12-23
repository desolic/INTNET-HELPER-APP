import { Fragment, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { useMe } from '../../api/queries'
import type { Me } from '../../api/types'
import { Card, Loading, NotLoaded } from '../../components/ui'
import { InstallHint } from '../../pwa/InstallHint'

/**
 * Zeigt `children` nur mit Konto. Ohne Anmeldung ein Hinweis statt einer Weiterleitung, damit es auch offline klappt.
 * Mit einem anderen Konto baut React den Inhalt neu auf: Formulare und Anzeigen dürfen nichts vom bisherigen übernehmen.
 */
export function RequireAccount({ title, children }: { title: string; children: (me: Me) => ReactNode }) {
  const { t } = useTranslation()
  const me = useMe()
  const location = useLocation()
  if (me.isPending && !me.isPaused) return <Loading />
  // Ob jemand angemeldet ist, weiß nur der Server. Ohne Antwort und ohne gespeichertes Konto also nicht „Bitte anmelden“
  // zeigen: Die Sitzung gilt vielleicht noch.
  if (me.data === undefined) {
    return (
      <section className="page">
        <h1>{title}</h1>
        <Card>
          <NotLoaded query={me} />
        </Card>
      </section>
    )
  }
  if (!me.data) {
    const next = encodeURIComponent(location.pathname + location.search)
    return (
      <section className="page">
        <h1>{title}</h1>
        <Card>
          <p>{t('auth.accountRequired')}</p>
          <div className="stack">
            <Link className="btn btn-primary" to={`/anmelden?next=${next}`}>
              {t('auth.loginTitle')}
            </Link>
            <Link className="btn btn-secondary" to="/registrieren">
              {t('auth.toRegister')}
            </Link>
          </div>
        </Card>
      </section>
    )
  }
  return <Fragment key={me.data.id}>{children(me.data)}</Fragment>
}

/** Rahmen des Helferbereichs */
export function HelperLayout() {
  const { t } = useTranslation()
  return <RequireAccount title={t('helper.title')}>{(me) => <HelperTabs me={me} />}</RequireAccount>
}

function HelperTabs({ me }: { me: Me }) {
  const { t } = useTranslation()
  const tabs = [
    { to: '/helfer', label: t('helper.tabs.myShifts'), end: true },
    { to: '/helfer/schichten', label: t('helper.tabs.plan') },
    { to: '/helfer/qr', label: t('helper.tabs.qr') },
    { to: '/helfer/profil', label: t('helper.tabs.profile') },
  ]
  return (
    <>
      <nav className="tabs" aria-label={t('helper.title')}>
        {tabs.map((tab) => (
          <NavLink key={tab.to} to={tab.to} end={tab.end}>
            {tab.label}
          </NavLink>
        ))}
      </nav>
      <InstallHint />
      {(me.leadAreaIds.length > 0 || me.isOrga) && (
        <div className="row" style={{ marginBottom: 12 }}>
          <Link className="btn btn-secondary" to="/bereich">
            {t('helper.leadEntry')}
          </Link>
          {me.isOrga && (
            <Link className="btn btn-secondary" to="/orga">
              {t('helper.orgaEntry')}
            </Link>
          )}
        </div>
      )}
      <Outlet />
    </>
  )
}
