import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import { dehydrate, QueryClient } from '@tanstack/react-query'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { del, get, set } from 'idb-keyval'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router/dom'
import { ApiRequestError } from './api/client'
import { ToastProvider } from './components/Toast'
import './i18n'
import { router } from './routes'
import './styles.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Zwischengespeicherte Daten zuerst zeigen, auch offline (LH-NF-02).
      networkMode: 'offlineFirst',
      gcTime: 7 * 24 * 60 * 60_000,
      retry: (count, err) => !(err instanceof ApiRequestError && err.status >= 400 && err.status < 500) && count < 2,
    },
    mutations: { networkMode: 'always' },
  },
})

const CACHE_KEY = 'roa-query-cache'
const CACHE_BUSTER = 'v1'

// Abfragen bleiben in IndexedDB erhalten, damit eigene Schichten, QR-Code und Programm ohne Empfang verfügbar sind.
const persister = createAsyncStoragePersister({
  storage: { getItem: (k) => get(k), setItem: (k, v) => set(k, v), removeItem: (k) => del(k) },
  key: CACHE_KEY,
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
  const snapshot = { buster: CACHE_BUSTER, timestamp: Date.now(), clientState: dehydrate(queryClient) }
  void set(CACHE_KEY, JSON.stringify(snapshot)).catch(() => undefined)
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
