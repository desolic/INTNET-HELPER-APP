import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { sql } from 'kysely'
import { afterAll, beforeEach, expect, vi } from 'vitest'
import { buildApp } from '../src/app.js'
import { loadConfig } from '../src/config.js'
import { createDb, type Database } from '../src/db/index.js'
import { createMemoryMailer } from '../src/lib/mailer.js'
import type { PushTransport } from '../src/lib/push.js'
import { TEST_DATABASE_URL } from './global-setup.js'

export const PUBLIC_URL = 'http://localhost:5173'

export interface TestContext {
  app: FastifyInstance
  db: Database
  mailer: ReturnType<typeof createMemoryMailer>
}

/** Baut für eine Testdatei die App gegen die Testdatenbank und leert die Tabellen vor jedem Test. */
export function useTestApp(
  options: { rateLimit?: boolean; pushTransport?: PushTransport; env?: Record<string, string> } = {},
): TestContext {
  const ctx = {} as TestContext
  const db = createDb(TEST_DATABASE_URL, 5)
  const mailer = createMemoryMailer()
  ctx.db = db
  ctx.mailer = mailer
  beforeEach(async () => {
    if (!ctx.app) {
      const config = loadConfig({
        NODE_ENV: 'test',
        DATABASE_URL: TEST_DATABASE_URL,
        PUBLIC_URL,
        ...options.env,
      })
      ctx.app = await buildApp({
        config,
        db,
        mailer,
        pushTransport: options.pushTransport ?? null,
        disableRateLimit: !options.rateLimit,
      })
    }
    mailer.reset()
    await resetDb(db)
    testNow = Date.now()
  })
  afterAll(async () => {
    await ctx.app?.close()
    await db.destroy()
  })
  return ctx
}

export async function resetDb(db: Database): Promise<void> {
  const { rows } = await sql<{ tablename: string }>`
    select tablename from pg_tables where schemaname = 'public' and tablename not like 'kysely_%'
  `.execute(db)
  if (!rows.length) return
  const list = rows.map((r) => `"${r.tablename}"`).join(', ')
  await sql.raw(`truncate ${list} restart identity cascade`).execute(db)
}

/**
 * Bezugszeit des laufenden Tests. Sie steht fest, damit zwei Aufrufe von hoursFromNow genau den gewünschten Abstand
 * haben: Sonst wäre eine Schicht von hoursFromNow(1) bis hoursFromNow(3) manchmal eine Millisekunde zu lang
 * für die Höchstdauer (shift_max_duration).
 */
let testNow = Date.now()

/** Ein Zeitpunkt relativ zum Beginn des laufenden Tests, in Stunden. */
export function hoursFromNow(h: number): string {
  return new Date(testNow + h * 3600_000).toISOString()
}

export async function createFestival(
  db: Database,
  values: Partial<{ year: number; signup_opens_at: string | null; is_active: boolean }> = {},
) {
  const year = values.year ?? new Date().getUTCFullYear() + 1
  return db
    .insertInto('festival')
    .values({
      year,
      name: `Römersee Open Air ${year}`,
      starts_on: `${year}-08-13`,
      ends_on: `${year}-08-15`,
      signup_opens_at: values.signup_opens_at ?? null,
      is_active: values.is_active ?? true,
    })
    .returningAll()
    .executeTakeFirstOrThrow()
}

export async function createArea(db: Database, festivalId: number, name = 'Hauptbar', minAge: number | null = null) {
  return db
    .insertInto('area')
    .values({ festival_id: festivalId, name, min_age: minAge })
    .returningAll()
    .executeTakeFirstOrThrow()
}

export async function createShift(
  db: Database,
  areaId: number,
  values: Partial<{
    starts_at: string
    ends_at: string
    capacity: number
    required_count: number
    requires_approval: boolean
    min_age: number | null
  }> = {},
) {
  return db
    .insertInto('shift')
    .values({
      area_id: areaId,
      starts_at: values.starts_at ?? hoursFromNow(24),
      ends_at: values.ends_at ?? hoursFromNow(26),
      capacity: values.capacity ?? 3,
      required_count: values.required_count ?? null,
      requires_approval: values.requires_approval ?? false,
      min_age: values.min_age ?? null,
    })
    .returningAll()
    .executeTakeFirstOrThrow()
}

let counter = 0

export function registerBody(overrides: Record<string, unknown> = {}) {
  counter += 1
  return {
    email: `helfer${counter}@example.org`,
    password: 'sicheres-passwort-1',
    displayName: `Helfer ${counter}`,
    phone: '+49 151 0000000',
    tshirtSize: 'M',
    birthYear: 1995,
    acceptPrivacy: true,
    ...overrides,
  }
}

export function sessionCookie(res: LightMyRequestResponse): string {
  const c = res.cookies.find((x) => x.name === 'roa_session')
  if (!c) throw new Error('Kein Sitzungs-Cookie gesetzt')
  return `roa_session=${c.value}`
}

/** Wartet, bis so viele andere Verbindungen an einer Sperre hängen. */
export async function waitForLocks(db: Database, count = 1): Promise<void> {
  await vi.waitFor(async () => {
    const { rows } = await sql<{ n: number }>`
      select count(distinct l.pid)::int as n from pg_locks l join pg_stat_activity a using (pid)
      where not l.granted and a.datname = current_database()`.execute(db)
    expect(rows[0]?.n).toBe(count)
  })
}

/** Registriert eine Person über die API und gibt Cookie und ID zurück. */
export async function registerUser(
  app: FastifyInstance,
  overrides: Record<string, unknown> = {},
  remoteAddress = '127.0.0.1',
) {
  const body = registerBody(overrides)
  const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: body, remoteAddress })
  if (res.statusCode !== 201) throw new Error(`Registrierung fehlgeschlagen: ${res.statusCode} ${res.body}`)
  return { cookie: sessionCookie(res), id: res.json().user.id as string, email: body.email as string, body }
}

/** Das Token aus dem Link in der Mail zum Zurücksetzen des Passworts. */
export function resetToken(mailText = ''): string {
  return decodeURIComponent(/token=([^\s]+)/.exec(mailText)?.[1] ?? '')
}

/** Letzte Nutzung aller Sitzungen der Person vor 100 Tagen: Die nächste Anfrage an die API verlängert sie. */
export async function ageSessions(db: Database, userId: string) {
  await db
    .updateTable('user_session')
    .set({ last_seen_at: hoursFromNow(-100 * 24), expires_at: hoursFromNow(80 * 24) })
    .where('user_id', '=', userId)
    .execute()
}

export async function makeOrga(db: Database, userId: string) {
  await db.updateTable('app_user').set({ is_orga: true }).where('id', '=', userId).execute()
}

export async function makeLead(db: Database, userId: string, areaId: number) {
  await db.insertInto('area_lead').values({ area_id: areaId, user_id: userId }).execute()
}
