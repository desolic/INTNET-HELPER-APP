import { useTranslation } from 'react-i18next'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { useMe } from '../../api/queries'
import { Card, Loading, NotLoaded } from '../../components/ui'
import { InstallHint } from '../../pwa/InstallHint'

/** Rahmen des Helferbereichs. Ohne Anmeldung ein Hinweis statt einer Weiterleitung, damit es auch offline klappt. */
export function HelperLayout() {
  const { t } = useTranslation()
  const me = useMe()
  const location = useLocation()
  if (me.isPending && !me.isPaused) return <Loading />
  // Ob jemand angemeldet ist, weiß nur der Server. Ohne Antwort und ohne gespeichertes Konto also nicht „Bitte anmelden“
  // zeigen: Die Sitzung gilt vielleicht noch.
  if (me.data === undefined) {
    return (
      <section className="page">
        <h1>{t('helper.title')}</h1>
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
        <h1>{t('helper.title')}</h1>
        <Card>
          <p>{t('helper.loginRequired')}</p>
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
      {(me.data.leadAreaIds.length > 0 || me.data.isOrga) && (
        <div className="row" style={{ marginBottom: 12 }}>
          {me.data.leadAreaIds.length > 0 && (
            <Link className="btn btn-secondary" to="/bereich">
              {t('helper.leadEntry')}
            </Link>
          )}
          {me.data.isOrga && (
            <Link className="btn btn-secondary" to="/orga">
              {t('helper.orgaEntry')}
            </Link>
          )}
        </div>
      )}
      {/* Mit einem anderen Konto neu aufbauen: Formulare und Anzeigen dürfen nichts vom bisherigen übernehmen. */}
      <Outlet key={me.data.id} />
    </>
  )
}
