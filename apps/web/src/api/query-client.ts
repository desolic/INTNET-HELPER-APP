import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { ApiRequestError } from './client'
import { qk } from './queries'

export function createQueryClient(): QueryClient {
  // Lehnt der Server eine Anfrage ohne gültige Sitzung ab, das Konto neu laden: Danach zeigt die App die Anmeldung.
  // Ebenso ohne ausreichende Rechte: Leitet die Person einen Bereich nicht mehr, verschwinden damit dessen Daten.
  // Am Code erkannt, nicht am Status 401, den auch ein falsches Passwort liefert (invalid_credentials). `exact`, sonst
  // lüden auch die Abfragen unter „me“ neu, deren 401 hier wieder ankäme.
  const onError = (err: unknown) => {
    if (err instanceof ApiRequestError && (err.code === 'unauthorized' || err.code === 'forbidden'))
      void queryClient.invalidateQueries({ queryKey: qk.me, exact: true })
  }
  const queryClient = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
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
  return queryClient
}

/**
 * Lädt nach, sobald eine ohne Verbindung gestartete App wieder online ist. TanStack Query hält das Gerät beim Start immer
 * für online und bemerkt deshalb den ersten Wechsel nicht: Der alte Stand bliebe stehen, obwohl der Hinweis „Offline“
 * verschwindet. Alle späteren Wechsel bemerkt es selbst. Den Startwert über onlineManager zu berichtigen hülfe auch.
 * Meldet sich ein Gerät aber zu Unrecht als offline, wiederholte TanStack Query dann keine gescheiterte Abfrage mehr.
 */
export function refetchAfterOfflineStart(queryClient: QueryClient): void {
  if (navigator.onLine) return
  const refetch = () => void queryClient.refetchQueries({ type: 'active', stale: true })
  window.addEventListener('online', refetch, { once: true })
}
