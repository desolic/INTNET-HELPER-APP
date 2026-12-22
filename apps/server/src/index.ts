import './env.js'
import { buildApp } from './app.js'
import { loadConfig } from './config.js'
import { createDb } from './db/index.js'
import { migrateToLatest } from './db/migrator.js'

const config = loadConfig()
const db = createDb(config.DATABASE_URL)
await migrateToLatest(db as never)
const app = await buildApp({ config, db, logger: true })

const shutdown = async () => {
  await app.close()
  await db.destroy()
  process.exit(0)
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)

await app.listen({ port: config.PORT, host: config.HOST })
