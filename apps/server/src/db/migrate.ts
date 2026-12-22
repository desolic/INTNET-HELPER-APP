import '../env.js'
import { loadConfig } from '../config.js'
import { createDb } from './index.js'
import { createMigrator } from './migrator.js'

const config = loadConfig()
const db = createDb(config.DATABASE_URL, 1)
const direction = process.argv[2] === 'down' ? 'down' : 'latest'
const migrator = createMigrator(db as never)
const { error, results } = direction === 'down' ? await migrator.migrateDown() : await migrator.migrateToLatest()
for (const r of results ?? []) console.log(`${r.status}: ${r.migrationName} (${r.direction})`)
if (!results?.length) console.log('Keine Migration auszuführen.')
await db.destroy()
if (error) {
  console.error(error)
  process.exit(1)
}
