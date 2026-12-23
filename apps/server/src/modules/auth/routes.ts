import { loginSchema, passwordResetConfirmSchema, passwordResetRequestSchema, registerSchema } from '@roa/shared'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { clearSessionCookie, deleteSession, startSession } from '../../lib/auth.js'
import { hashPassword, randomToken, sha256, verifyPassword } from '../../lib/crypto.js'
import { ApiError } from '../../lib/errors.js'
import { getActiveFestival } from '../../lib/festival.js'
import { AUTO_GENERATED, withoutAddresses } from '../../lib/mailer.js'
import { parse } from '../../lib/validate.js'
import { loadMe } from '../me/profile.js'

const RESET_VALID_MS = 60 * 60 * 1000

const logoutSchema = z.object({ pushEndpoint: z.string().min(1).max(2048).optional() })

// Vergleichswert, damit eine Anmeldung mit unbekannter E-Mail genauso lange dauert wie mit bekannter.
let dummyHash: Promise<string> | undefined

const routes: FastifyPluginAsync = async (app) => {
  app.post('/auth/register', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request, reply) => {
    const input = parse(registerSchema, request.body)
    const email = input.email.toLowerCase()
    const exists = await app.db.selectFrom('app_user').select('id').where('email', '=', email).executeTakeFirst()
    if (exists) throw new ApiError(409, 'email_taken')

    const passwordHash = await hashPassword(input.password)
    const festival = await getActiveFestival(app.db)
    const user = await app.db.transaction().execute(async (trx) => {
      const created = await trx
        .insertInto('app_user')
        .values({
          email,
          password_hash: passwordHash,
          display_name: input.displayName,
          phone: input.phone,
          tshirt_size: input.tshirtSize,
          birth_year: input.birthYear,
          experience: input.experience ?? null,
          qr_token: randomToken(18),
          privacy_accepted_at: new Date().toISOString(),
        })
        // Zwei gleichzeitige Registrierungen mit derselben Adresse kommen beide an der Prüfung oben vorbei.
        .onConflict((oc) => oc.column('email').doNothing())
        .returning('id')
        .executeTakeFirst()
      if (!created) throw new ApiError(409, 'email_taken')
      if (festival && input.preferredAreaIds.length) {
        // Nur Bereiche des aktiven Festivaljahrs übernehmen.
        const areas = await trx
          .selectFrom('area')
          .select('id')
          .where('festival_id', '=', festival.id)
          .where('id', 'in', input.preferredAreaIds)
          .execute()
        if (areas.length) {
          await trx
            .insertInto('area_preference')
            .values(areas.map((a) => ({ user_id: created.id, area_id: a.id })))
            .execute()
        }
      }
      return created
    })

    await startSession(app, request, reply, user.id)
    return reply.status(201).send({ user: await loadMe(app.db, user.id) })
  })

  app.post('/auth/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const input = parse(loginSchema, request.body)
    const user = await app.db
      .selectFrom('app_user')
      .select(['id', 'password_hash'])
      .where('email', '=', input.email.toLowerCase())
      .executeTakeFirst()
    if (!user) {
      dummyHash ??= hashPassword(randomToken())
      await verifyPassword(await dummyHash, input.password)
      throw new ApiError(401, 'invalid_credentials')
    }
    if (!(await verifyPassword(user.password_hash, input.password))) throw new ApiError(401, 'invalid_credentials')
    await app.db.transaction().execute(async (trx) => {
      // Während der Prüfung kann das Passwort geändert worden sein. Dabei endeten alle Sitzungen, und mit dem alten
      // Passwort darf keine neue entstehen. Die Sperre gilt bis zum Anlegen der Sitzung.
      const unchanged = await trx
        .selectFrom('app_user')
        .select('id')
        .where('id', '=', user.id)
        .where('password_hash', '=', user.password_hash)
        .forShare()
        .executeTakeFirst()
      if (!unchanged) throw new ApiError(401, 'invalid_credentials')
      await startSession(app, request, reply, user.id, trx)
    })
    return { user: await loadMe(app.db, user.id) }
  })

  // Abmelden. Nennt die App dabei das Push-Abo dieses Geräts, fällt es in derselben Anfrage weg: Ein abgemeldetes
  // Gerät soll keine Schicht-Infos mehr anzeigen, und die App braucht dafür keine zweite Anfrage, die scheitern kann.
  app.post('/auth/logout', async (request, reply) => {
    // Der Body ist freiwillig. Ein unlesbarer Body darf das Abmelden nicht verhindern.
    const body = logoutSchema.safeParse(request.body ?? {})
    const pushEndpoint = body.success ? body.data.pushEndpoint : undefined
    const user = request.user
    // Zuerst die Sitzung: Das wartet auf ein Eintragen des Abos, das gerade läuft (holdSession). Danach ist es hier zu
    // sehen und wird mit gelöscht.
    await app.db.transaction().execute(async (trx) => {
      await deleteSession(trx, request)
      if (!user || !pushEndpoint) return
      await trx
        .deleteFrom('push_subscription')
        .where('endpoint', '=', pushEndpoint)
        .where('user_id', '=', user.id)
        .execute()
    })
    clearSessionCookie(reply)
    return reply.status(204).send()
  })

  app.get('/auth/me', async (request) => {
    return { user: request.user ? await loadMe(app.db, request.user.id) : null }
  })

  app.post(
    '/auth/password-reset/request',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { email } = parse(passwordResetRequestSchema, request.body)
      const user = await app.db
        .selectFrom('app_user')
        .select(['id', 'email'])
        .where('email', '=', email.toLowerCase())
        .executeTakeFirst()
      // Die Antwort nennt nicht, ob die Adresse registriert ist. Geheim bleibt das trotzdem nicht: Nur bei einem
      // vorhandenen Konto wartet die Anfrage auf den Mailserver und meldet dessen Fehler, damit niemand vergeblich auf
      // die Mail wartet. Auch die Registrierung nennt vergebene Adressen (email_taken).
      if (user) {
        const token = randomToken()
        await app.db
          .insertInto('password_reset')
          .values({
            token_hash: sha256(token),
            user_id: user.id,
            expires_at: new Date(Date.now() + RESET_VALID_MS).toISOString(),
          })
          .execute()
        const link = `${app.config.PUBLIC_URL.replace(/\/$/, '')}/passwort-neu?token=${encodeURIComponent(token)}`
        // Anrede ohne Namen, siehe mailText in notify/content.ts.
        const mail = {
          to: user.email,
          subject: 'Neues Passwort für die Helfer-App',
          headers: AUTO_GENERATED,
          text: `Hallo,\n\nüber diesen Link kannst du ein neues Passwort festlegen. Er gilt eine Stunde:\n${link}\n\nWenn du das nicht angefordert hast, ignoriere diese Mail einfach.`,
        }
        await app.mailer.send(mail).catch((err: unknown) => {
          // Nur den Text weitergeben: Das Fehlerobjekt von nodemailer enthält die Adresse des Empfängers, und der
          // Fehler landet im Protokoll.
          throw new Error(`Passwort-Link nicht verschickt: ${withoutAddresses(String(err))}`)
        })
      }
      return reply.status(204).send()
    },
  )

  app.post(
    '/auth/password-reset/confirm',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const input = parse(passwordResetConfirmSchema, request.body)
      const tokenHash = sha256(input.token)
      const passwordHash = await hashPassword(input.password)
      const ok = await app.db.transaction().execute(async (trx) => {
        // Zuerst das Konto sperren, danach die Links. Der Passwortwechsel im Profil hält dieselbe Reihenfolge ein.
        // Sonst warten zwei Anfragen mit zwei offenen Links derselben Person gegenseitig aufeinander, und PostgreSQL
        // bricht eine davon ab.
        await trx
          .selectFrom('app_user')
          .select('id')
          .where('id', '=', (eb) =>
            eb.selectFrom('password_reset').select('user_id').where('token_hash', '=', tokenHash),
          )
          .forNoKeyUpdate()
          .execute()
        const reset = await trx
          .selectFrom('password_reset')
          .select(['user_id', 'expires_at', 'used_at'])
          .where('token_hash', '=', tokenHash)
          .forUpdate()
          .executeTakeFirst()
        if (!reset || reset.used_at || new Date(reset.expires_at).getTime() <= Date.now()) return false
        await trx
          .updateTable('password_reset')
          .set({ used_at: new Date().toISOString() })
          .where('token_hash', '=', tokenHash)
          .execute()
        await trx
          .updateTable('app_user')
          .set({ password_hash: passwordHash, updated_at: new Date().toISOString() })
          .where('id', '=', reset.user_id)
          .execute()
        // Alle bestehenden Sitzungen beenden und alle Push-Abos löschen: Ein abgemeldetes Gerät soll keine
        // Schicht-Infos mehr bekommen. Wer sich wieder anmeldet, dessen App trägt das Abo neu ein.
        await trx.deleteFrom('user_session').where('user_id', '=', reset.user_id).execute()
        await trx.deleteFrom('push_subscription').where('user_id', '=', reset.user_id).execute()
        // Weitere offene Links entwerten: Wer einen davon abgefangen hat, könnte das neue Passwort sonst ersetzen.
        await trx
          .deleteFrom('password_reset')
          .where('user_id', '=', reset.user_id)
          .where('used_at', 'is', null)
          .execute()
        return true
      })
      if (!ok) throw new ApiError(400, 'invalid_token')
      return reply.status(204).send()
    },
  )
}

export default routes
