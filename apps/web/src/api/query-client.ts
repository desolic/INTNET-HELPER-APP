import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { ApiRequestError } from './client'
import { qk } from './queries'

export function createQueryClient(): QueryClient {
  // Lehnt der Server eine Anfrage ohne gültige Sitzung ab, das Konto neu laden: Danach zeigt die App die Anmeldung.
  // Am Code erkannt, nicht am Status 401, den auch ein falsches Passwort liefert (invalid_credentials). `exact`, sonst
  // lüden auch die Abfragen unter „me“ neu, deren 401 hier wieder ankäme.
  const onError = (err: unknown) => {
    if (err instanceof ApiRequestError && err.code === 'unauthorized')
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
