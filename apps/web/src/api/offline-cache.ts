import { type DehydratedState, dehydrate, type QueryClient } from '@tanstack/react-query'
import { update } from 'idb-keyval'
import { OFFLINE_CACHE_KEY, qk } from './queries'
import type { Me } from './types'

export const CACHE_BUSTER = 'v1'

interface Snapshot {
  buster: string
  timestamp: number
  clientState: DehydratedState
}

/**
 * Schreibt den aktuellen Stand im Format des Persisters in den Offline-Speicher: alle Abfragen mit Daten, auch wenn ihr
 * letztes Nachladen gescheitert ist. Die Voreinstellung ließe diese weg. Bei schlechtem Empfang fehlte dann nach einem
 * Neustart das Konto, und der Helferbereich verlangte eine Anmeldung, statt QR-Code und Schichten zu zeigen.
 *
 * Alle Tabs der App teilen sich den Speicher. Gehört der gespeicherte Stand zum selben Konto (oder ist hier wie dort
 * niemand angemeldet), bleibt deshalb je Abfrage der neuere erhalten: Ein Tab, der den QR-Code nie geladen hat, darf ihn
 * nicht löschen. `update` liest und schreibt in einem Schritt.
 */
export async function writeOfflineCache(qc: QueryClient): Promise<void> {
  const me = qc.getQueryData<Me | null>(qk.me)
  // Das Konto ist noch nicht bekannt, etwa nach einem Kontowechsel in einem anderen Tab ohne Verbindung zum Server. Der
  // andere Tab hat den Speicher schon neu gefüllt, hier gibt es nichts Besseres.
  if (me === undefined) return
  const own = dehydrate(qc, { shouldDehydrateQuery: (query) => query.state.data !== undefined })
  await update<unknown>(OFFLINE_CACHE_KEY, (stored) => {
    const queries = new Map(own.queries.map((query) => [query.queryHash, query]))
    for (const other of storedQueries(stored, me)) {
      const mine = queries.get(other.queryHash)
      const loadedAt = other.state.dataUpdatedAt
      // Ein Zeitpunkt in der Zukunft stammt von einer falsch gestellten Uhr und sagt nicht, was neuer ist.
      if (!mine || (mine.state.dataUpdatedAt < loadedAt && loadedAt <= Date.now())) queries.set(other.queryHash, other)
    }
    const clientState = { ...own, queries: [...queries.values()] }
    return JSON.stringify({ buster: CACHE_BUSTER, timestamp: Date.now(), clientState } satisfies Snapshot)
  })
}

/** Gespeicherte Abfragen dieses Kontos. Leer bei einem anderen Konto, einer anderen Fassung oder unlesbarem Inhalt. */
function storedQueries(stored: unknown, me: Me | null): DehydratedState['queries'] {
  if (typeof stored !== 'string') return []
  try {
    const { buster, clientState } = JSON.parse(stored) as Snapshot
    const account = clientState.queries.find((query) => query.queryHash === JSON.stringify(qk.me))
    const sameAccount = account !== undefined && (account.state.data as Me | null)?.id === me?.id
    return buster === CACHE_BUSTER && sameAccount ? clientState.queries : []
  } catch {
    return []
  }
}
