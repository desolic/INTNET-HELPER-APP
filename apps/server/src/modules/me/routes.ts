import {
  availabilitySchema,
  HELPER_QR_PREFIX,
  passwordChangeSchema,
  preferencesSchema,
  profileUpdateSchema,
} from '@roa/shared'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { clearSessionCookie, rateLimitKeyByUser, requireUser, SESSION_COOKIE } from '../../lib/auth.js'
import { hashPassword, randomToken, sha256, verifyPassword } from '../../lib/crypto.js'
import { ApiError } from '../../lib/errors.js'
import { getActiveFestival, requireActiveFestival } from '../../lib/festival.js'
import { pushServiceHost } from '../../lib/push.js'
import { parse } from '../../lib/validate.js'
import { listMyShifts } from '../shifts/queries.js'
import { loadMe } from './profile.js'

const deleteSchema = z.object({ password: z.string().min(1).max(200) })

const routes: FastifyPluginAsync = async (app) => {
  // Anfragegrenze je Konto: Alle Routen hier verlangen eine Anmeldung.
  const perUser = (max: number, timeWindow: string) => ({
    config: { rateLimit: { max, timeWindow, keyGenerator: rateLimitKeyByUser } },
  })

  app.get('/me', async (request) => {
    const user = requireUser(request)
    return { user: await loadMe(app.db, user.id) }
  })

  app.patch('/me', async (request) => {
    const user = requireUser(request)
    const input = parse(profileUpdateSchema, request.body)
    const set: Record<string, unknown> = {}
    if (input.displayName !== undefined) set.display_name = input.displayName
    if (input.phone !== undefined) set.phone = input.phone
    if (input.tshirtSize !== undefined) set.tshirt_size = input.tshirtSize
    if (input.birthYear !== undefined) set.birth_year = input.birthYear
    if (input.experience !== undefined) set.experience = input.experience
    if (input.notifyEmail !== undefined) set.notify_email = input.notifyEmail
    if (Object.keys(set).length) {
      await app.db
        .updateTable('app_user')
        .set({ ...set, updated_at: new Date().toISOString() })
        .where('id', '=', user.id)
        .execute()
    }
    return { user: await loadMe(app.db, user.id) }
  })

  app.post('/me/password', perUser(10, '1 minute'), async (request, reply) => {
    const user = requireUser(request)
    const input = parse(passwordChangeSchema, request.body)
    const row = await app.db
      .selectFrom('app_user')
      .select('password_hash')
      .where('id', '=', user.id)
      .executeTakeFirstOrThrow()
    if (!(await verifyPassword(row.password_hash, input.currentPassword))) {
      throw new ApiError(401, 'invalid_credentials')
    }
    const passwordHash = await hashPassword(input.newPassword)
    const current = request.cookies[SESSION_COOKIE]
    await app.db.transaction().execute(async (trx) => {
      // Das Konto zuerst, wie beim Einlösen eines Links (auth/routes.ts), damit sich beide nicht gegenseitig sperren.
      // Nur, wenn das geprüfte Passwort noch gilt: Sonst ersetzte jemand mit dem alten Passwort das neue, das gerade
      // über einen Link gesetzt wurde.
      const changed = await trx
        .updateTable('app_user')
        .set({ password_hash: passwordHash, updated_at: new Date().toISOString() })
        .where('id', '=', user.id)
        .where('password_hash', '=', row.password_hash)
        .returning('id')
        .executeTakeFirst()
      if (!changed) throw new ApiError(401, 'invalid_credentials')
      // Offene Links zum Zurücksetzen entwerten: Wer einen davon abgefangen hat, könnte das neue Passwort sonst ersetzen.
      await trx.deleteFrom('password_reset').where('user_id', '=', user.id).where('used_at', 'is', null).execute()
      // Andere Geräte abmelden, das aktuelle bleibt angemeldet.
      let del = trx.deleteFrom('user_session').where('user_id', '=', user.id)
      if (current) del = del.where('token_hash', '<>', sha256(current))
      await del.execute()
      // Push-Abos hängen am Konto, nicht an der Sitzung. Deshalb fallen hier alle weg, sonst bekäme ein abgemeldetes
      // Gerät weiter Schicht-Infos. Das aktuelle Gerät trägt sein Abo mit der nächsten Statusmeldung wieder ein.
      await trx.deleteFrom('push_subscription').where('user_id', '=', user.id).execute()
    })
    return reply.status(204).send()
  })

  // Konto löschen (LH-F-03). Einteilungen, Verfügbarkeiten und Push-Abos werden mitgelöscht.
  app.delete('/me', perUser(5, '1 minute'), async (request, reply) => {
    const user = requireUser(request)
    const { password } = parse(deleteSchema, request.body)
    const row = await app.db
      .selectFrom('app_user')
      .select('password_hash')
      .where('id', '=', user.id)
      .executeTakeFirstOrThrow()
    if (!(await verifyPassword(row.password_hash, password))) throw new ApiError(401, 'invalid_credentials')
    // Nur mit dem Passwort, das noch gilt, wie beim Passwortwechsel. Die Sitzungen löscht die Datenbank mit.
    const deleted = await app.db
      .deleteFrom('app_user')
      .where('id', '=', user.id)
      .where('password_hash', '=', row.password_hash)
      .returning('id')
      .executeTakeFirst()
    if (!deleted) throw new ApiError(401, 'invalid_credentials')
    clearSessionCookie(reply)
    return reply.status(204).send()
  })

  // Datenauskunft zum Herunterladen (gedacht für DSGVO Art. 15 und 20). Sie enthält Profil, Wunschbereiche,
  // Verfügbarkeit, Einteilungen, Sitzungen, Push-Abos und Benachrichtigungen samt Zustellungen je Gerät.
  // Nicht enthalten sind: Passwort-Hash, QR-Token, Zeitpunkt der Datenschutz-Einwilligung, Anfragen zum Zurücksetzen
  // des Passworts, Scan-Ereignisse (ihre Zeiten stehen bei den Einteilungen, nach 7 Tagen sind sie gelöscht) sowie
  // interne Zähler, Fristen und Fehlertexte der Zustellung. Von einem Push-Abo
  // steht nur der Rechnername des Push-Dienstes darin: Wer Adresse, Schlüssel oder die Kennung der App-Installation
  // kennt, könnte das Abo übernehmen oder löschen. Ob dieser Umfang Art. 15 genügt, ist nicht geprüft.
  app.get('/me/export', async (request, reply) => {
    const user = requireUser(request)
    const profile = await loadMe(app.db, user.id)
    const assignments = await app.db
      .selectFrom('shift_assignment as a')
      .innerJoin('shift as s', 's.id', 'a.shift_id')
      .innerJoin('area as ar', 'ar.id', 's.area_id')
      .select([
        'ar.name as area',
        's.title',
        's.starts_at as startsAt',
        's.ends_at as endsAt',
        'a.status',
        'a.source',
        'a.created_at as createdAt',
        'a.checked_in_at as checkedInAt',
        'a.checked_out_at as checkedOutAt',
      ])
      .where('a.user_id', '=', user.id)
      .orderBy('s.starts_at')
      .execute()
    const availability = await app.db
      .selectFrom('availability')
      .select(['kind', 'starts_at as startsAt', 'ends_at as endsAt'])
      .where('user_id', '=', user.id)
      .execute()
    const preferences = await app.db
      .selectFrom('area_preference as p')
      .innerJoin('area as a', 'a.id', 'p.area_id')
      .select('a.name')
      .where('p.user_id', '=', user.id)
      .execute()
    const sessions = await app.db
      .selectFrom('user_session')
      .select(['created_at as createdAt', 'last_seen_at as lastSeenAt', 'user_agent as userAgent'])
      .where('user_id', '=', user.id)
      .execute()
    const push = await app.db
      .selectFrom('push_subscription')
      .select([
        'endpoint',
        'created_at as createdAt',
        'last_success_at as lastSuccessAt',
        'last_ack_at as lastAckAt',
        'last_seen_at as lastSeenAt',
      ])
      .where('user_id', '=', user.id)
      .orderBy('created_at')
      .execute()
    const notifications = await app.db
      .selectFrom('notification')
      .select([
        'id',
        'kind',
        'data',
        'created_at as createdAt',
        'expires_at as expiresAt',
        'push_result as pushResult',
        'push_acked_at as pushAckedAt',
        'email_result as emailResult',
        'email_reason as emailReason',
        'done_at as doneAt',
      ])
      .where('user_id', '=', user.id)
      .orderBy('created_at')
      .execute()
    // Die id einer Zustellung ist das Bestätigungs-Token der Push-Nachricht und bleibt deshalb weg.
    const deliveries = await app.db
      .selectFrom('push_delivery as d')
      .innerJoin('notification as n', 'n.id', 'd.notification_id')
      .select(['d.notification_id as notificationId', 'd.status', 'd.created_at as createdAt', 'd.acked_at as ackedAt'])
      .where('n.user_id', '=', user.id)
      .orderBy('d.created_at')
      .execute()
    reply.header('content-disposition', 'attachment; filename="meine-daten.json"')
    return {
      exportedAt: new Date().toISOString(),
      profile,
      preferredAreas: preferences.map((p) => p.name),
      availability,
      assignments,
      sessions,
      pushSubscriptions: push.map(({ endpoint, ...sub }) => ({ pushService: pushServiceHost(endpoint), ...sub })),
      notifications: notifications.map(({ id, ...n }) => ({
        ...n,
        deliveries: deliveries
          .filter((d) => d.notificationId === id)
          .map(({ status, createdAt, ackedAt }) => ({ status, createdAt, ackedAt })),
      })),
    }
  })

  // Verfügbarkeit im aktiven Festivaljahr (LH-F-02, LH-F-16).
  app.get('/me/availability', async (request) => {
    const user = requireUser(request)
    const festival = await getActiveFestival(app.db)
    if (!festival) return { slots: [] }
    const slots = await app.db
      .selectFrom('availability')
      .select(['kind', 'starts_at as startsAt', 'ends_at as endsAt'])
      .where('user_id', '=', user.id)
      .where('festival_id', '=', festival.id)
      .orderBy('starts_at')
      .execute()
    return { slots }
  })

  app.put('/me/availability', async (request) => {
    const user = requireUser(request)
    const { slots } = parse(availabilitySchema, request.body)
    const festival = await requireActiveFestival(app.db)
    await app.db.transaction().execute(async (trx) => {
      await trx
        .deleteFrom('availability')
        .where('user_id', '=', user.id)
        .where('festival_id', '=', festival.id)
        .execute()
      if (slots.length) {
        await trx
          .insertInto('availability')
          .values(
            slots.map((s) => ({
              user_id: user.id,
              festival_id: festival.id,
              kind: s.kind,
              starts_at: s.startsAt,
              ends_at: s.endsAt,
            })),
          )
          .execute()
      }
    })
    return { slots: slots.toSorted((a, b) => a.startsAt.localeCompare(b.startsAt)) }
  })

  // Wunschbereiche im aktiven Festivaljahr (LH-F-01).
  app.get('/me/preferences', async (request) => {
    const user = requireUser(request)
    const festival = await getActiveFestival(app.db)
    if (!festival) return { areaIds: [] }
    const rows = await app.db
      .selectFrom('area_preference as p')
      .innerJoin('area as a', 'a.id', 'p.area_id')
      .select('p.area_id')
      .where('p.user_id', '=', user.id)
      .where('a.festival_id', '=', festival.id)
      .execute()
    return { areaIds: rows.map((r) => r.area_id) }
  })

  app.put('/me/preferences', async (request) => {
    const user = requireUser(request)
    const { areaIds } = parse(preferencesSchema, request.body)
    const festival = await requireActiveFestival(app.db)
    const valid = areaIds.length
      ? await app.db
          .selectFrom('area')
          .select('id')
          .where('festival_id', '=', festival.id)
          .where('id', 'in', areaIds)
          .execute()
      : []
    await app.db.transaction().execute(async (trx) => {
      const festivalAreas = trx.selectFrom('area').select('id').where('festival_id', '=', festival.id)
      await trx
        .deleteFrom('area_preference')
        .where('user_id', '=', user.id)
        .where('area_id', 'in', festivalAreas)
        .execute()
      if (valid.length) {
        await trx
          .insertInto('area_preference')
          .values(valid.map((a) => ({ user_id: user.id, area_id: a.id })))
          .execute()
      }
    })
    return { areaIds: valid.map((a) => a.id).toSorted((a, b) => a - b) }
  })

  // Eigene Schichten auf einen Blick (LH-F-13).
  app.get('/me/shifts', async (request) => {
    const user = requireUser(request)
    const festival = await getActiveFestival(app.db)
    if (!festival) return { assignments: [] }
    return { assignments: await listMyShifts(app.db, festival.id, user.id) }
  })

  // Persönlicher QR-Code für Check-in und Schichtende (LH-F-30, LH-F-40). Die App speichert ihn für offline.
  app.get('/me/qr', async (request) => {
    const user = requireUser(request)
    const row = await app.db
      .selectFrom('app_user')
      .select('qr_token')
      .where('id', '=', user.id)
      .executeTakeFirstOrThrow()
    return { payload: HELPER_QR_PREFIX + row.qr_token }
  })

  app.post('/me/qr/rotate', async (request) => {
    const user = requireUser(request)
    const token = randomToken(18)
    await app.db.updateTable('app_user').set({ qr_token: token }).where('id', '=', user.id).execute()
    return { payload: HELPER_QR_PREFIX + token }
  })
}

export default routes
