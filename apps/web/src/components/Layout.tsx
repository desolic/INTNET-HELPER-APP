import { useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, NavLink, Outlet, useMatch } from 'react-router'
import { useMe } from '../api/queries'
import { usePreparedScanner, useSendScans } from '../features/lead/scans'
import { useOnline } from '../lib/online'
import { usePushStateReport } from '../pwa/push'
import { useServiceWorker } from '../pwa/register'
import { BarIcon, HelperIcon, HomeIcon, InfoIcon, ProgramIcon } from './icons'
import { Button } from './ui'

export function Layout() {
  const { t } = useTranslation()
  const online = useOnline()
  const { updateReady, applyUpdate } = useServiceWorker()
  const top = useTopBarHeight()
  const me = useMe()
  // Hier statt im Helferbereich: Die installierte App startet auf der Startseite (start_url „/“).
  usePushStateReport(me.data?.id)
  // Wartende Scans gehen auch dann raus, wenn die Bereichsleitung gerade eine andere Seite offen hat.
  useSendScans()
  usePreparedScanner()
  const leading = useMatch('/bereich/*')
  const items = [
    { to: '/', label: t('nav.home'), icon: <HomeIcon />, end: true },
    { to: '/programm', label: t('nav.program'), icon: <ProgramIcon /> },
    { to: '/bars', label: t('nav.bars'), icon: <BarIcon /> },
    { to: '/infos', label: t('nav.info'), icon: <InfoIcon /> },
    { to: '/helfer', label: t('nav.helper'), icon: <HelperIcon /> },
  ]
  return (
    <>
      <a className="skip-link" href="#main">
        {t('app.skipToContent')}
      </a>
      {/* Ein gemeinsamer Kopfbereich: Er beginnt unter Statusleiste, Notch bzw. Dynamic Island (safe-area-inset-top). */}
      <div className="app-top" ref={top}>
        {!online && <div className="banner banner-offline">{t('app.offline')}</div>}
        {updateReady && (
          <div className="banner banner-update">
            <span>{t('app.updateAvailable')}</span>
            <Button variant="secondary" onClick={applyUpdate}>
              {t('app.updateNow')}
            </Button>
          </div>
        )}
        <header className="app-header">
          <Link to="/">
            <img src="/icons/icon-192.png" alt="" width={36} height={36} />
            {t('app.name')}
          </Link>
        </header>
      </div>
      <main id="main">
        <Outlet />
        <nav className="footer-links" aria-label={t('nav.imprint')}>
          <Link to="/impressum">{t('nav.imprint')}</Link>
          <Link to="/datenschutz">{t('nav.privacy')}</Link>
        </nav>
      </main>
      <nav className="bottom-nav" aria-label={t('nav.main')}>
        {items.map((i) => (
          <NavLink
            key={i.to}
            to={i.to}
            end={i.end}
            // Zur Bereichsleitung geht es über den Helferbereich.
            className={({ isActive }) => (isActive || (leading && i.to === '/helfer') ? 'active' : '')}
          >
            {i.icon}
            <span>{i.label}</span>
          </NavLink>
        ))}
      </nav>
    </>
  )
}

/** Schreibt die Höhe des Kopfbereichs nach --top-h, damit klebende Zwischenüberschriften darunter bleiben. */
function useTopBarHeight() {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const set = () => document.documentElement.style.setProperty('--top-h', `${el.offsetHeight}px`)
    set()
    const ro = new ResizeObserver(set)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return ref
}
