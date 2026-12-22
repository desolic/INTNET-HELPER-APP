import { useEffect, useState } from 'react'
import { Workbox } from 'workbox-window'

let wb: Workbox | null = null
/** Nur neu laden, wenn der Nutzer das Update in diesem Tab selbst angestoßen hat. */
let reloadWhenControlling = false

/** Registriert den Service Worker (nur im gebauten Zustand) und meldet, wenn eine neue Version wartet. */
export function useServiceWorker() {
  const [updateReady, setUpdateReady] = useState(false)
  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
    wb = new Workbox('/sw.js')
    wb.addEventListener('waiting', () => setUpdateReady(true))
    // Beim ersten Besuch übernimmt der Service Worker die Seite ebenfalls (clientsClaim). Ein Neuladen an dieser Stelle
    // würde Eingaben und Klicks verwerfen, deshalb nur nach „Jetzt aktualisieren“.
    wb.addEventListener('controlling', () => {
      if (reloadWhenControlling) window.location.reload()
    })
    void wb.register()
  }, [])
  return {
    updateReady,
    applyUpdate: () => {
      reloadWhenControlling = true
      wb?.messageSkipWaiting()
    },
  }
}
