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

export function createDb(connectionString: string, max = 10): Database {
  return new Kysely<DB>({
    dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString, max }) }),
  })
}
