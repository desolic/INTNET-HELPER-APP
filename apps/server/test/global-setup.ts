import pg from 'pg'
import { createDb } from '../src/db/index.js'
import { migrateToLatest } from '../src/db/migrator.js'

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://roa:roa@localhost:5432/roa_test'

/** Legt die Testdatenbank neu an und spielt alle Migrationen ein. */
export default async function setup() {
  const url = new URL(TEST_DATABASE_URL)
  const dbName = url.pathname.slice(1)
  const adminUrl = new URL(TEST_DATABASE_URL)
  adminUrl.pathname = '/postgres'
  const admin = new pg.Client({ connectionString: adminUrl.toString() })
  await admin.connect()
  await admin.query(`drop database if exists "${dbName}" with (force)`)
  await admin.query(`create database "${dbName}"`)
  await admin.end()
  const db = createDb(TEST_DATABASE_URL, 1)
  await migrateToLatest(db as never)
  await db.destroy()
}
