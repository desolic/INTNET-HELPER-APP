import { Kysely, PostgresDialect } from 'kysely'
import pg from 'pg'
import type { DB } from './types.js'

// timestamptz als ISO-String statt Date liefern, damit die API ohne Umwandlung JSON ausgeben kann.
pg.types.setTypeParser(pg.types.builtins.TIMESTAMPTZ, (v) => new Date(v).toISOString())
// date (ohne Uhrzeit) unverändert als YYYY-MM-DD lassen, sonst verschiebt die Zeitzone den Tag.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v)
// bigint (z. B. count(*)) als Zahl. Die Mengen in dieser App bleiben weit unter 2^53.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number.parseInt(v, 10))

export type Database = Kysely<DB>

/**
 * Bricht eine Verbindung ab, zum Beispiel beim Neustart von PostgreSQL, meldet pg das als Ereignis `error`. Hört
 * niemand zu, beendet Node den ganzen Prozess. Dafür braucht es beide Zuhörer: Der Pool meldet nur unbenutzte
 * Verbindungen, eine ausgeliehene (offene Transaktion) meldet sich selbst. Danach ersetzt der Pool die Verbindung.
 */
export function createDb(
  connectionString: string,
  max = 10,
  logError: (message: string) => void = console.error,
): Database {
  const pool = new pg.Pool({ connectionString, max })
  pool.on('connect', (client) => {
    // Nur Meldung und Code: Am Fehlerobjekt hängt die ganze Verbindung samt Angaben zum Datenbankzugang.
    client.on('error', (err: Error & { code?: string }) => {
      logError(`Datenbankverbindung abgebrochen: ${err.message}${err.code ? ` (${err.code})` : ''}`)
    })
  })
  // Diese Fehler hat schon die Verbindung selbst protokolliert.
  pool.on('error', () => {})
  return new Kysely<DB>({ dialect: new PostgresDialect({ pool }) })
}
