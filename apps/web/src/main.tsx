import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { del, get } from 'idb-keyval'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router/dom'
import { CACHE_BUSTER, dropExpiredLeadAreas, writeOfflineCache } from './api/offline-cache'
import { OFFLINE_CACHE_KEY, qk, syncAccountAcrossTabs } from './api/queries'
import { createQueryClient, refetchAfterOfflineStart } from './api/query-client'
import { ToastProvider } from './components/Toast'
import './i18n'
import { watchInstallPrompt } from './pwa/install'
import { router } from './routes'
import './styles.css'

const queryClient = createQueryClient()
refetchAfterOfflineStart(queryClient)
syncAccountAcrossTabs(queryClient)
watchInstallPrompt(() => Boolean(queryClient.getQueryData(qk.me)))

// Abfragen bleiben in IndexedDB erhalten, damit eigene Schichten, QR-Code und Programm ohne Empfang verfügbar sind.
const persister = createAsyncStoragePersister({
  storage: {
    getItem: (k) => get(k),
    // Den Stand erst beim Schreiben lesen, nicht den übergebenen nehmen: Der stammt von der ersten von mehreren
    // Änderungen. Bei einem Kontowechsel stünden sonst bis zum nächsten Schreiben noch Daten des bisherigen Kontos da.
    setItem: () => writeOfflineCache(queryClient),
    removeItem: (k) => del(k),
  },
  key: OFFLINE_CACHE_KEY,
})

/**
 * Der Persister schreibt verzögert (throttleTime, etwa eine Sekunde). Wer direkt nach dem Laden das Handy sperrt oder
 * die App wechselt, hätte den letzten Stand (z. B. den QR-Code) sonst nicht im Offline-Speicher. Deshalb sofort
 * schreiben, sobald die App in den Hintergrund geht. Erst nach dem Wiederherstellen, sonst überschriebe ein leerer
 * Stand den gespeicherten.
 * Grenze: Beim Neuladen oder Schließen der Seite kommt der Schreibvorgang nicht mehr an (gemessen in Chromium und
 * WebKit mit Playwright, 21.12.2026). Dann fehlt, was in der letzten Sekunde geladen wurde.
 */
let cacheRestored = false
function flushCache(): void {
  if (!cacheRestored) return
  void writeOfflineCache(queryClient).catch(() => undefined)
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushCache()
})
window.addEventListener('pagehide', flushCache)

// Speicher möglichst vor dem automatischen Löschen schützen.
void navigator.storage?.persist?.().catch(() => undefined)

const root = document.getElementById('root')
if (!root) throw new Error('#root fehlt')
createRoot(root).render(
  <StrictMode>
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{ persister, maxAge: 30 * 24 * 60 * 60_000, buster: CACHE_BUSTER }}
      onSuccess={() => {
        dropExpiredLeadAreas(queryClient)
        cacheRestored = true
      }}
    >
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </PersistQueryClientProvider>
  </StrictMode>,
)
