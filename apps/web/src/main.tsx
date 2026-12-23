import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import { dehydrate } from '@tanstack/react-query'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { del, get, set } from 'idb-keyval'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router/dom'
import { OFFLINE_CACHE_KEY, qk, syncAccountAcrossTabs } from './api/queries'
import { createQueryClient } from './api/query-client'
import { ToastProvider } from './components/Toast'
import './i18n'
import { watchInstallPrompt } from './pwa/install'
import { router } from './routes'
import './styles.css'

const queryClient = createQueryClient()
syncAccountAcrossTabs(queryClient)
watchInstallPrompt(() => Boolean(queryClient.getQueryData(qk.me)))

const CACHE_BUSTER = 'v1'

/**
 * Aktueller Stand im Format des Persisters: alle Abfragen mit Daten, auch wenn ihr letztes Nachladen gescheitert ist.
 * Die Voreinstellung ließe diese weg. Bei schlechtem Empfang fehlte dann nach einem Neustart das Konto, und der
 * Helferbereich verlangte eine Anmeldung, statt QR-Code und Schichten zu zeigen.
 */
function snapshot(): string {
  const clientState = dehydrate(queryClient, { shouldDehydrateQuery: (query) => query.state.data !== undefined })
  return JSON.stringify({ buster: CACHE_BUSTER, timestamp: Date.now(), clientState })
}

// Abfragen bleiben in IndexedDB erhalten, damit eigene Schichten, QR-Code und Programm ohne Empfang verfügbar sind.
const persister = createAsyncStoragePersister({
  storage: {
    getItem: (k) => get(k),
    // Den Stand erst beim Schreiben lesen, nicht den übergebenen nehmen: Der stammt von der ersten von mehreren
    // Änderungen. Bei einem Kontowechsel stünden sonst bis zum nächsten Schreiben noch Daten des bisherigen Kontos da.
    setItem: (k) => set(k, snapshot()),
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
  void set(OFFLINE_CACHE_KEY, snapshot()).catch(() => undefined)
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
        cacheRestored = true
      }}
    >
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </PersistQueryClientProvider>
  </StrictMode>,
)
