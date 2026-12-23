import { type Kysely, sql } from 'kysely'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDb } from '../src/db/index.js'
import { TEST_DATABASE_URL } from './global-setup.js'

describe('Abgebrochene Datenbankverbindung', () => {
  const messages: string[] = []
  // Nur eine Verbindung, damit feststeht, welche getroffen wird.
  const db = createDb(TEST_DATABASE_URL, 1, (message) => messages.push(message))
  const other = createDb(TEST_DATABASE_URL, 1)
  beforeEach(() => {
    messages.length = 0
  })
  afterAll(async () => {
    await db.destroy()
    await other.destroy()
  })

  // biome-ignore lint/suspicious/noExplicitAny: Verbindung oder Transaktion, die Tabellen spielen keine Rolle.
  const backendPid = async (conn: Kysely<any>) =>
    (await sql<{ pid: number }>`select pg_backend_pid() as pid`.execute(conn)).rows[0]?.pid

  /** Beendet genau diese Verbindung, wie es ein Neustart von PostgreSQL mit allen tut. */
  const terminate = async (pid: number | undefined) => {
    await sql`select pg_terminate_backend(${pid}::int)`.execute(other)
    await vi.waitFor(() => expect(messages).not.toHaveLength(0))
  }

  /** Erst nach der Transaktion aufrufen: Scheitert ein `expect` darin, sieht das aus wie der erwartete Abbruch. */
  const expectLogged = () => {
    // In einer Transaktion meldet pg zusätzlich das Ende der Verbindung.
    expect(messages[0]).toMatch(/^Datenbankverbindung abgebrochen: [^{}]+ \(57P01\)$/)
    // Nur Meldung und Code, keine Angaben zum Datenbankzugang.
    const { username, pathname } = new URL(TEST_DATABASE_URL)
    for (const message of messages) {
      expect(message).toMatch(/^Datenbankverbindung abgebrochen: [^{}]+$/)
      expect(message).not.toContain(pathname.slice(1))
      expect(message).not.toMatch(new RegExp(`\\b${username}\\b`))
    }
  }

  it('beendet den Prozess nicht, wenn die Verbindung gerade unbenutzt ist', async () => {
    const pid = await backendPid(db)
    await terminate(pid)
    expectLogged()
    expect(await backendPid(db)).not.toBe(pid)
  })

  it('beendet den Prozess nicht, wenn gerade eine Transaktion offen ist', async () => {
    let pid: number | undefined
    let terminated = false
    const work = db.transaction().execute(async (trx) => {
      pid = await backendPid(trx)
      await terminate(pid)
      terminated = true
      await backendPid(trx)
    })
    await expect(work).rejects.toThrow(/connection|queryable/i)
    expect(terminated).toBe(true)
    expectLogged()
    expect(await backendPid(db)).not.toBe(pid)
  })
})
