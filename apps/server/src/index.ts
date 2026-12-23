import './env.js'
import { buildApp } from './app.js'
import { loadConfig } from './config.js'
import { createDb } from './db/index.js'
import { migrateToLatest } from './db/migrator.js'

const config = loadConfig()
// Das Protokoll der App gibt es erst nach buildApp.
let logDbError: (message: string) => void = console.error
const db = createDb(config.DATABASE_URL, 10, (message) => logDbError(message))
await migrateToLatest(db as never)
const app = await buildApp({ config, db, logger: true })
logDbError = (message) => app.log.error(message)

const shutdown = async () => {
  await app.close()
  await db.destroy()
  process.exit(0)
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)

await app.listen({ port: config.PORT, host: config.HOST })
