import type { FastifyPluginAsync } from 'fastify'
import { sql } from 'kysely'
import { z } from 'zod'
import { holdSession, rateLimitKeyByUser, requireUser } from '../../lib/auth.js'
import { ApiError } from '../../lib/errors.js'
import { isAllowedPushEndpoint } from '../../lib/push.js'
import { parse } from '../../lib/validate.js'
import { acknowledgeDelivery, saveSubscription } from './service.js'

/** Schlüssel in base64url. `check` prüft die dekodierten Bytes. */
const base64urlBytes = (maxLength: number, check: (bytes: Buffer) => boolean) =>
  z
    .string()
    .max(maxLength)
    .regex(/^[A-Za-z0-9_-]+={0,2}$/)
    .refine((value) => check(Buffer.from(value, 'base64url')))

/**
 * Die Schlüssel eines Push-Abos (RFC 8291): p256dh ist ein unkomprimierter Punkt auf P-256, also 65 Bytes mit 0x04 am
 * Anfang, auth sind 16 Bytes. Mit einem p256dh anderer Länge oder einem kürzeren auth scheitert die Verschlüsselung
 * bei jeder Nachricht schon vor der Anfrage an den Push-Dienst. Das zählt als vorübergehender Fehler, das Abo fiele
 * also nie weg. Deshalb hier ablehnen.
 */
const subscriptionSchema = z.object({
  endpoint: z.string().min(10).max(2048),
  keys: z.object({
    p256dh: base64urlBytes(100, (bytes) => bytes.length === 65 && bytes[0] === 0x04),
    auth: base64urlBytes(32, (bytes) => bytes.length === 16),
  }),
})

const subscribeSchema = z.object({
  subscription: subscriptionSchema,
  installationId: z.uuid(),
})

const stateSchema = z.object({
  installationId: z.uuid(),
  endpoint: z.string().max(2048).nullable(),
  permission: z.enum(['granted', 'denied', 'default', 'unsupported']),
})

const renewSchema = z.object({
  oldEndpoint: z.string().max(2048),
  subscription: subscriptionSchema,
})

const endpointSchema = z.object({ endpoint: z.string().max(2048) })
const ackSchema = z.object({ id: z.uuid() })

/**
 * Push-Abos der Geräte (LH-F-50). Die App meldet bei jedem Start und beim Wechsel in den Vordergrund, ob Push auf dem
 * Gerät noch erlaubt und abonniert ist. Safari auf iOS meldet geänderte Abos nicht von selbst
 * (kein pushsubscriptionchange), und ein abgemeldetes Abo fällt dem Server sonst erst spät oder gar nicht auf.
 */
const routes: FastifyPluginAsync = async (app) => {
  const allowedHosts = app.config.PUSH_ENDPOINT_HOSTS
  // Anfragegrenze je Konto für die Routen mit Anmeldung. /push/ack ist öffentlich und zählt je IP-Adresse.
  const perUser = (max: number, timeWindow: string) => ({
    config: { rateLimit: { max, timeWindow, keyGenerator: rateLimitKeyByUser } },
  })

  const checkEndpoint = (endpoint: string) => {
    if (!isAllowedPushEndpoint(endpoint, allowedHosts)) throw new ApiError(400, 'push_endpoint_not_allowed')
  }

  // Öffentlicher VAPID-Schlüssel des Servers. null = Push auf dem Server nicht eingerichtet.
  const publicKey = () => (app.pushTransport ? app.config.VAPID_PUBLIC_KEY : null)

  // Schlüssel für pushManager.subscribe().
  app.get('/push/key', async () => ({ publicKey: publicKey() }))

  app.put('/push/subscription', perUser(20, '10 minutes'), async (request, reply) => {
    const user = requireUser(request)
    if (!app.pushTransport) throw new ApiError(409, 'push_not_configured')
    const input = parse(subscribeSchema, request.body)
    checkEndpoint(input.subscription.endpoint)
    await saveSubscription(
      app.db,
      user.id,
      {
        endpoint: input.subscription.endpoint,
        p256dh: input.subscription.keys.p256dh,
        auth: input.subscription.keys.auth,
        installationId: input.installationId,
      },
      (trx) => holdSession(trx, request),
    )
    return reply.status(204).send()
  })

  // Push auf diesem Gerät abschalten, auch beim Abmelden.
  app.post('/push/unsubscribe', async (request, reply) => {
    const user = requireUser(request)
    const { endpoint } = parse(endpointSchema, request.body)
    await app.db
      .deleteFrom('push_subscription')
      .where('endpoint', '=', endpoint)
      .where('user_id', '=', user.id)
      .execute()
    return reply.status(204).send()
  })

  // Statusmeldung der App. known = der Server kennt das Abo dieses Geräts für die angemeldete Person.
  // publicKey kommt mit, damit die App ein Abo erkennt, das noch mit einem früheren Schlüssel angelegt wurde.
  app.post('/push/state', perUser(60, '10 minutes'), async (request) => {
    const user = requireUser(request)
    const input = parse(stateSchema, request.body)
    if (input.endpoint === null || input.permission !== 'granted') {
      await app.db
        .deleteFrom('push_subscription')
        .where('user_id', '=', user.id)
        .where('installation_id', '=', input.installationId)
        .execute()
      return { known: false, publicKey: publicKey() }
    }
    const known = await app.db
      .updateTable('push_subscription')
      .set({ last_seen_at: sql<string>`now()`, installation_id: input.installationId })
      .where('endpoint', '=', input.endpoint)
      .where('user_id', '=', user.id)
      .returning('id')
      .executeTakeFirst()
    if (!known) {
      // Das Abo dieses Browsers ist noch unter einem anderen Konto eingetragen (Kontowechsel ohne Abmelden, oder die
      // Sitzung der Vorperson endete auf dem Server). Die angemeldete Sitzung hat das Abo des Browsers in der Hand,
      // also darf es für das andere Konto nicht weiterlaufen: Sonst zeigt dieses Gerät dessen Schicht-Infos an.
      await app.db
        .deleteFrom('push_subscription')
        .where('endpoint', '=', input.endpoint)
        .where('user_id', '!=', user.id)
        .execute()
    }
    // Ersetzte Abos dieses Geräts löschen.
    await app.db
      .deleteFrom('push_subscription')
      .where('user_id', '=', user.id)
      .where('installation_id', '=', input.installationId)
      .where('endpoint', '!=', input.endpoint)
      .execute()
    return { known: Boolean(known), publicKey: publicKey() }
  })

  // Der Service Worker hat nach pushsubscriptionchange neu abonniert (Firefox ab 137). Chrome nennt bei diesem Ereignis
  // kein altes Abo und kommt hier nicht an.
  app.post('/push/renew', perUser(20, '10 minutes'), async (request, reply) => {
    const user = requireUser(request)
    const input = parse(renewSchema, request.body)
    checkEndpoint(input.subscription.endpoint)
    const old = await app.db
      .selectFrom('push_subscription')
      .select('installation_id')
      .where('endpoint', '=', input.oldEndpoint)
      .where('user_id', '=', user.id)
      .executeTakeFirst()
    if (!old?.installation_id) throw new ApiError(404, 'not_found')
    await saveSubscription(
      app.db,
      user.id,
      {
        endpoint: input.subscription.endpoint,
        p256dh: input.subscription.keys.p256dh,
        auth: input.subscription.keys.auth,
        installationId: old.installation_id,
      },
      (trx) => holdSession(trx, request),
    )
    return reply.status(204).send()
  })

  // Empfangsbestätigung aus dem Service Worker. Antwortet immer gleich, damit sich keine Tokens erraten lassen.
  app.post('/push/ack', { config: { rateLimit: { max: 300, timeWindow: '1 minute' } } }, async (request, reply) => {
    const input = ackSchema.safeParse(request.body)
    if (input.success) await acknowledgeDelivery(app.db, input.data.id.toLowerCase())
    return reply.status(204).send()
  })
}

export default routes
