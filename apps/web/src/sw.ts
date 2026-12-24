/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core'
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { QR_READER_CACHE } from './lib/qr-reader-cache'
import { addNewQrReader, removeOldQrReader } from './lib/qr-reader-update'
import { registerPushHandlers } from './pwa/sw-push'

interface AppFile {
  url: string
  revision: string | null
}
declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: AppFile[] }

const files: AppFile[] = self.__WB_MANIFEST
// Den Decoder für QR-Codes speichern nur Geräte, die ihn brauchen (lib/qr-reader.ts).
const isQrReader = ({ url }: AppFile) => url.endsWith('.wasm')

// App-Hülle vorab speichern, damit die App offline startet (LH-NF-02). API-Daten hält die App selbst in IndexedDB.
cleanupOutdatedCaches()
precacheAndRoute(files.filter((file) => !isQrReader(file)))
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//] }))

/** Ohne den Decoder läuft alles andere trotzdem. Ein Fehler darf das Update nicht verhindern. */
async function withQrReader(run: (cache: Cache, url: string) => Promise<void>): Promise<void> {
  const url = files.find(isQrReader)?.url
  if (!url) return
  try {
    await run(await caches.open(QR_READER_CACHE), `/${url}`)
  } catch {
    // Dann lädt ihn die App, sobald sie Verbindung hat.
  }
}
self.addEventListener('install', (event) => event.waitUntil(withQrReader(addNewQrReader)))
self.addEventListener('activate', (event) => event.waitUntil(withQrReader(removeOldQrReader)))

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting()
})
clientsClaim()

registerPushHandlers(self)
