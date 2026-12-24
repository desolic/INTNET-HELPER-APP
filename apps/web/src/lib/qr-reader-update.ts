/**
 * Hält den Decoder für QR-Codes bei Updates der App aktuell, aufgerufen vom Service Worker. Sein Dateiname enthält einen
 * Hash. Startete die neue App das erste Mal ohne Verbindung, fehlte sonst der neue Decoder, obwohl der alte da ist.
 */

/** Beim Installieren: lädt den neuen, aber nur auf Geräten, die schon einen haben. Der alte bleibt für die alte App. */
export async function addNewQrReader(cache: Cache, url: string): Promise<void> {
  if ((await cache.keys()).length === 0 || (await cache.match(url))) return
  await cache.add(url)
}

/** Beim Aktivieren: löscht den alten, sofern der neue da ist. */
export async function removeOldQrReader(cache: Cache, url: string): Promise<void> {
  if (!(await cache.match(url))) return
  for (const request of await cache.keys()) if (!request.url.endsWith(url)) await cache.delete(request)
}
