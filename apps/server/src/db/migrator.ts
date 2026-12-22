import type { Kysely } from 'kysely'
import { Migrator } from 'kysely/migration'
import { migrations } from './migrations/index.js'

export function createMigrator(db: Kysely<unknown>): Migrator {
  return new Migrator({ db, provider: { getMigrations: async () => migrations } })
}

export async function migrateToLatest(db: Kysely<unknown>): Promise<void> {
  const { error, results } = await createMigrator(db).migrateToLatest()
  for (const r of results ?? []) {
    if (r.status === 'Error') console.error(`Migration ${r.migrationName} fehlgeschlagen`)
  }
  if (error) throw error
}
