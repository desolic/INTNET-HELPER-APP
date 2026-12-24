import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Database } from '../db/index.js'
import { randomToken, sha256 } from './crypto.js'
import { forbidden, unauthorized } from './errors.js'

export const SESSION_COOKIE = 'roa_session'
/** Lange Laufzeit, damit niemand am Festivalwochenende neu anmelden muss. Verlängert sich bei Nutzung. */
const SESSION_DAYS = 180
const TOUCH_INTERVAL_MS = 60 * 60 * 1000

export interface SessionUser {
  id: string
  email: string
  displayName: string
  isOrga: boolean
  /** Bereiche, die diese Person leitet (Bereichsleitung). */
  leadAreaIds: number[]
}

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null
  }
}

function cookieOptions(app: FastifyInstance) {
  return {
    path: '/',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: app.config.PUBLIC_URL.startsWith('https://'),
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  }
}

/** Legt eine Sitzung an und setzt das Cookie. Mit `db` innerhalb einer laufenden Transaktion. */
export async function startSession(
  app: FastifyInstance,
  request: FastifyRequest,
  reply: FastifyReply,
  userId: string,
  db: Database = app.db,
) {
  const token = randomToken()
  await db
    .insertInto('user_session')
    .values({
      token_hash: sha256(token),
      user_id: userId,
      expires_at: new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString(),
      user_agent: request.headers['user-agent']?.slice(0, 300) ?? null,
    })
    .execute()
  reply.setCookie(SESSION_COOKIE, token, cookieOptions(app))
}

/** Beendet die Sitzung in der Datenbank. Das Cookie löscht clearSessionCookie(). */
export async function deleteSession(db: Database, request: FastifyRequest): Promise<void> {
  const token = request.cookies[SESSION_COOKIE]
  if (token) await db.deleteFrom('user_session').where('token_hash', '=', sha256(token)).execute()
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: '/' })
}

/**
 * Hält Konto und Sitzung bis zum Ende der Transaktion fest, 401 ohne gültige Sitzung. Für Änderungen, die mit dem Abmelden
 * oder einem neuen Passwort wieder verschwinden sollen: Der Sitzungs-Hook läuft schon nach den Kopfzeilen, bis der Body
 * da ist, kann die Sitzung beendet sein.
 * Zuerst das Konto, wie beim Passwortwechsel und beim Löschen des Kontos. Sonst sperren sich beide gegenseitig.
 */
export async function holdSession(trx: Database, request: FastifyRequest): Promise<void> {
  const { id } = requireUser(request)
  await trx.selectFrom('app_user').select('id').where('id', '=', id).forShare().execute()
  const session = await trx
    .selectFrom('user_session')
    .select('user_id')
    .where('token_hash', '=', sha256(request.cookies[SESSION_COOKIE] ?? ''))
    .forShare()
    .executeTakeFirst()
  if (!session) throw unauthorized()
}

/**
 * Lädt bei jeder Anfrage die Person zur Sitzung, falls ein gültiges Cookie vorliegt. Gehört in den /api-Bereich: Beim
 * Verlängern trägt die Antwort das Sitzungs-Cookie. An einer statischen Datei, die auch gemeinsame Zwischenspeicher
 * aufheben dürfen, könnte es sonst bei anderen Personen ankommen.
 */
export function registerSessionHook(app: FastifyInstance): void {
  app.decorateRequest('user', null)
  app.addHook('onRequest', async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE]
    if (!token) return
    const hash = sha256(token)
    const row = await app.db
      .selectFrom('user_session as s')
      .innerJoin('app_user as u', 'u.id', 's.user_id')
      .select(['u.id', 'u.email', 'u.display_name', 'u.is_orga', 's.expires_at', 's.last_seen_at'])
      .where('s.token_hash', '=', hash)
      .executeTakeFirst()
    if (!row) return
    const now = Date.now()
    if (new Date(row.expires_at).getTime() <= now) {
      await app.db.deleteFrom('user_session').where('token_hash', '=', hash).execute()
      return
    }
    if (now - new Date(row.last_seen_at).getTime() > TOUCH_INTERVAL_MS) {
      await app.db
        .updateTable('user_session')
        .set({
          last_seen_at: new Date(now).toISOString(),
          expires_at: new Date(now + SESSION_DAYS * 86400_000).toISOString(),
        })
        .where('token_hash', '=', hash)
        .execute()
      // Der Browser löscht das Cookie nach der Laufzeit, die beim Setzen galt. Deshalb mit verlängern.
      reply.setCookie(SESSION_COOKIE, token, cookieOptions(app))
    }
    request.user = {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      isOrga: row.is_orga,
      leadAreaIds: await loadLeadAreaIds(app.db, row.id),
    }
  })
}

/**
 * Schlüssel der Anfragegrenze für Routen mit Anmeldung: je Konto statt je IP-Adresse. Sonst teilen sich alle Geräte
 * hinter derselben öffentlichen Adresse ein Kontingent, etwa viele Helfer im selben WLAN. Ohne Anmeldung zählt die
 * IP-Adresse. Die Person ist hier schon geladen: Der Sitzungs-Hook hängt am /api-Bereich, die Anfragegrenze an der
 * Route, und Fastify führt die Hooks des Bereichs zuerst aus.
 * Nicht für öffentliche Routen wie Anmeldung oder /push/ack: Dort bekäme man mit jedem neuen Konto ein neues Kontingent.
 */
export function rateLimitKeyByUser(request: FastifyRequest): string {
  return request.user?.id ?? request.ip
}

export function requireUser(request: FastifyRequest): SessionUser {
  if (!request.user) throw unauthorized()
  return request.user
}

export function requireOrga(request: FastifyRequest): SessionUser {
  const user = requireUser(request)
  if (!user.isOrga) throw forbidden()
  return user
}

/** Bereiche, die eine Person im aktiven Festivaljahr leitet. Aus früheren Jahren bleiben ihre Einträge erhalten. */
export async function loadLeadAreaIds(db: Database, userId: string): Promise<number[]> {
  const rows = await db
    .selectFrom('area_lead as l')
    .innerJoin('area as a', 'a.id', 'l.area_id')
    .innerJoin('festival as f', 'f.id', 'a.festival_id')
    .select('l.area_id')
    .where('l.user_id', '=', userId)
    .where('f.is_active', '=', true)
    .orderBy('a.sort_order')
    .orderBy('a.id')
    .execute()
  return rows.map((r) => r.area_id)
}

/** Bereichsleitung des Bereichs oder zentrale Orga. */
export function requireLeadOf(request: FastifyRequest, areaId: number): SessionUser {
  const user = requireUser(request)
  if (!user.isOrga && !user.leadAreaIds.includes(areaId)) throw forbidden()
  return user
}

export function isLeadOrOrga(user: SessionUser): boolean {
  return user.isOrga || user.leadAreaIds.length > 0
}
