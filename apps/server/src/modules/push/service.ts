import { sql } from 'kysely'
import type { Database } from '../../db/index.js'
import { sha256 } from '../../lib/crypto.js'
import { ApiError } from '../../lib/errors.js'
import {
  buildPushPayload,
  isApplePushEndpoint,
  type PushMessage,
  type PushOutcome,
  type PushTransport,
  type TransportResult,
} from '../../lib/push.js'

/**
 * Web Push an alle Geräte einer Person und Empfangsbestätigung (LH-F-50, LH-F-52).
 *
 * Ein „angenommen“ des Push-Dienstes heißt nicht, dass die Nachricht angezeigt wurde (RFC 8030, Abschnitt 5). Der
 * Service Worker bestätigt deshalb jede Nachricht über /api/push/ack. Bleibt die Bestätigung bis zur Frist aus, geht
 * die Nachricht per E-Mail raus (siehe notify/service.ts).
 *
 * Was die Bestätigung belegt, hängt vom Weg ab: Bei einer gewöhnlichen Push-Nachricht zeigt der Service Worker die
 * Mitteilung an und bestätigt danach. Bei Declarative Web Push (Apples Push-Dienst, siehe buildPushPayload) zeigt der
 * Browser die Mitteilung erst an, wenn der Service Worker fertig ist. Die Bestätigung geht dort also vor der Anzeige
 * raus und heißt nur „der Service Worker ist gelaufen“ (Push-API-Spezifikation, „Receiving a Push Message“, und
 * WebKit-Quelltext). Nicht auf echten Geräten geprüft.
 */

export interface PushContext {
  db: Database
  /** null = Push auf dem Server nicht eingerichtet (keine VAPID-Schlüssel) */
  transport: PushTransport | null
  publicUrl: string
  log: (msg: string, err?: unknown) => void
}

export interface PushSendInput {
  notificationId: string
  message: PushMessage
  ttl: number
  urgency: 'normal' | 'high'
  topic?: string
}

export interface PushSendResult {
  outcome: PushOutcome
  /** Alle Geräte, die angenommen haben, haben zuletzt mehrfach nicht bestätigt: lieber gleich auch per E-Mail. */
  unreliable: boolean
  /** Ein Push-Dienst hat die Aufbewahrungsfrist gekürzt (RFC 8030, Abschnitt 5.2). */
  ttlShortened: boolean
}

/** Ab so vielen unbestätigten Nachrichten hintereinander gilt ein Gerät als unzuverlässig. */
export const UNRELIABLE_AFTER = 2
/**
 * Nach so vielen Ablehnungen (400/401/403/413 …) seit dem letzten Erfolg wird ein Abo gelöscht, sofern Push in dieser
 * Zeit für ein anderes Gerät beim selben Dienst funktioniert hat. Vorübergehende Fehler zählen nicht mit.
 */
export const DELETE_AFTER_REJECTIONS = 5
/** Höchstzahl Geräte mit Push je Person. Ältere Abos fallen weg. */
export const MAX_SUBSCRIPTIONS_PER_USER = 10

export async function sendPushToUser(ctx: PushContext, userId: string, input: PushSendInput): Promise<PushSendResult> {
  const none: PushSendResult = { outcome: 'no_subscription', unreliable: false, ttlShortened: false }
  if (!ctx.transport) return none
  const subs = await ctx.db
    .selectFrom('push_subscription')
    .select(['id', 'endpoint', 'p256dh', 'auth', 'consecutive_unacked'])
    .where('user_id', '=', userId)
    .execute()
  if (!subs.length) return none

  const transport = ctx.transport
  const results = await Promise.all(
    subs.map(async (sub) => {
      // Ein Fehler bei einem Gerät darf die anderen nicht mitreißen. Beispiel: Das Abo wurde gelöscht, nachdem es
      // oben gelesen wurde (Abmelden auf diesem Gerät), dann scheitert das Anlegen der Zustellung. Für dieses eine
      // Gerät gilt der Versuch als vorübergehend gescheitert, das Gesamtergebnis ergibt sich aus den übrigen.
      const result = await sendToDevice(ctx, transport, sub, input).catch((err): TransportResult => {
        ctx.log('Push an ein Gerät gescheitert', err)
        return { kind: 'transient', status: null, reason: errorMessage(err) }
      })
      return { sub, result }
    }),
  )

  const accepted = results.filter((r) => r.result.kind === 'accepted')
  if (accepted.length) {
    return {
      outcome: 'sent',
      unreliable: accepted.every((r) => r.sub.consecutive_unacked >= UNRELIABLE_AFTER),
      ttlShortened: accepted.some((r) => r.result.kind === 'accepted' && r.result.ttl !== null),
    }
  }
  const allGone = results.every((r) => r.result.kind === 'gone')
  return { outcome: allGone ? 'no_subscription' : 'failed', unreliable: false, ttlShortened: false }
}

function errorMessage(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 200)
}

/** Legt die Zustellung für ein Gerät an, sendet und hält das Ergebnis fest. */
async function sendToDevice(
  ctx: PushContext,
  transport: PushTransport,
  sub: { id: string; endpoint: string; p256dh: string; auth: string },
  input: PushSendInput,
): Promise<TransportResult> {
  const delivery = await ctx.db
    .insertInto('push_delivery')
    .values({ notification_id: input.notificationId, subscription_id: sub.id })
    .returning('id')
    .executeTakeFirstOrThrow()
  const payload = buildPushPayload(input.message, {
    publicUrl: ctx.publicUrl,
    ackId: delivery.id,
    declarative: isApplePushEndpoint(sub.endpoint),
  })
  const request = { payload, ttl: input.ttl, urgency: input.urgency, topic: input.topic }
  // Der Versand über web-push meldet Fehler als Ergebnis. Wirft ein Transport trotzdem, zählt das wie ein Netzwerkfehler.
  const result = await transport(sub, request).catch(
    (err): TransportResult => ({ kind: 'transient', status: null, reason: errorMessage(err) }),
  )
  await recordResult(ctx, sub, delivery.id, result)
  return result
}

async function recordResult(
  ctx: PushContext,
  sub: { id: string; endpoint: string; p256dh: string },
  deliveryId: string,
  result: TransportResult,
): Promise<void> {
  const { db } = ctx
  const status = result.status ?? null
  if (result.kind === 'accepted') {
    // Eine Bestätigung kann schneller da sein als diese Zeile. Dann bleibt es bei „acked“.
    await db
      .updateTable('push_delivery')
      .set({ status: 'accepted', http_status: status })
      .where('id', '=', deliveryId)
      .where('status', '=', 'pending')
      .execute()
    await db
      .updateTable('push_subscription')
      .set({ failure_count: 0, first_rejected_at: null, last_error: null, last_success_at: sql<string>`now()` })
      .where('id', '=', sub.id)
      .execute()
    return
  }

  const reason = result.reason ? `${status ?? '-'} ${result.reason}` : `${status ?? 'Netzwerk'}`
  // Auch hier kann das Gerät schon bestätigt haben: Bei einer Zeitüberschreitung hat der Push-Dienst die Nachricht
  // manchmal trotzdem angenommen.
  await db
    .updateTable('push_delivery')
    .set({ status: result.kind === 'gone' ? 'gone' : 'failed', http_status: status })
    .where('id', '=', deliveryId)
    .where('status', '=', 'pending')
    .execute()

  if (result.kind === 'gone') {
    // Abo abgelaufen oder abgemeldet (404/410). Meldet der Browser dasselbe Abo noch einmal, lehnt saveSubscription()
    // es ab, und das Profil zeigt Push als ausgeschaltet.
    await db.transaction().execute(async (trx) => {
      await trx.deleteFrom('push_subscription').where('id', '=', sub.id).execute()
      await rememberGone(trx, sub)
    })
    return
  }

  if (result.kind === 'transient') {
    // Vorübergehend (429, 5xx, Netzwerk, Zeitüberschreitung): nur festhalten. Das sagt nichts über dieses Abo aus
    // und zählt deshalb nicht als Ablehnung.
    await db
      .updateTable('push_subscription')
      .set({ last_error: reason.slice(0, 300) })
      .where('id', '=', sub.id)
      .execute()
    return
  }

  // Abgelehnt (400/401/403/413 …): meist ein Fehler bei uns, etwa falsche VAPID-Schlüssel. Dann trifft es alle Geräte,
  // und Löschen wäre falsch. Gelöscht wird nur, wenn dasselbe Abo mehrfach abgelehnt wurde und Push seit seiner ersten
  // Ablehnung bei einem anderen Gerät desselben Dienstes funktioniert hat. Dann liegt es an diesem einen Abo, z. B. weil
  // es mit einem anderen Schlüssel angelegt wurde. Ein Erfolg von vor der ersten Ablehnung belegt das nicht: Er kann
  // aus der Zeit vor einer Störung stammen, die alle Geräte trifft.
  await db
    .updateTable('push_subscription')
    .set({
      failure_count: sql<number>`failure_count + 1`,
      first_rejected_at: sql<string>`coalesce(first_rejected_at, now())`,
      last_error: reason.slice(0, 300),
    })
    .where('id', '=', sub.id)
    .execute()
  ctx.log(`Push abgelehnt (${reason}). VAPID-Konfiguration prüfen, wenn das bei vielen Geräten auftritt.`)
  const sameService = `${new URL(sub.endpoint).origin}/`
  await db.transaction().execute(async (trx) => {
    const deleted = await sql`
      delete from push_subscription s
      where s.id = ${sub.id} and s.failure_count >= ${DELETE_AFTER_REJECTIONS}
        and exists (
          select 1 from push_subscription other
          where other.id <> s.id and starts_with(other.endpoint, ${sameService})
            and other.last_success_at > s.first_rejected_at
        )
    `.execute(trx)
    if (deleted.numAffectedRows) await rememberGone(trx, sub)
  })
}

/**
 * Kennung eines Abos in der Liste der erloschenen. Mit dem Schlüssel, nicht nur mit der Adresse: Legt ein Gerät ein neues
 * Abo an, hat es neue Schlüssel und zählt nicht als erloschen, selbst wenn der Push-Dienst die Adresse noch einmal
 * vergibt. Das soll er nach der Push API nicht tun.
 */
const goneHash = (sub: { endpoint: string; p256dh: string }) => sha256(`${sub.endpoint}\n${sub.p256dh}`)

/** Merkt sich ein Abo, das nicht mehr zu gebrauchen ist. */
async function rememberGone(db: Database, sub: { endpoint: string; p256dh: string }): Promise<void> {
  await db
    .insertInto('push_endpoint_gone')
    .values({ subscription_hash: goneHash(sub) })
    .onConflict((oc) => oc.column('subscription_hash').doNothing())
    .execute()
}

/**
 * Bestätigung vom Gerät. Das Token ist die zufällige id der Zustellung, daher ohne Anmeldung gültig.
 * Ist die Benachrichtigung noch offen und Push angenommen, ist sie damit erledigt, ohne E-Mail.
 */
export async function acknowledgeDelivery(db: Database, deliveryId: string): Promise<boolean> {
  const delivery = await db
    .updateTable('push_delivery')
    .set({ status: 'acked', acked_at: sql<string>`now()` })
    .where('id', '=', deliveryId)
    .where('status', 'in', ['pending', 'accepted', 'missed'])
    .returning(['notification_id', 'subscription_id'])
    .executeTakeFirst()
  if (!delivery) return false
  if (delivery.subscription_id) {
    await db
      .updateTable('push_subscription')
      .set({ consecutive_unacked: 0, last_ack_at: sql<string>`now()` })
      .where('id', '=', delivery.subscription_id)
      .execute()
  }
  await db
    .updateTable('notification')
    .set({ push_acked_at: sql<string>`coalesce(push_acked_at, now())` })
    .where('id', '=', delivery.notification_id)
    .execute()
  await db
    .updateTable('notification')
    .set({ email_result: 'not_needed', done_at: sql<string>`now()` })
    .where('id', '=', delivery.notification_id)
    .where('done_at', 'is', null)
    .where('push_result', '=', 'sent')
    .where('email_reason', 'is', null)
    .execute()
  return true
}

/**
 * Nach Ablauf der Frist: angenommene, aber nicht bestätigte Zustellungen als verpasst zählen. Wer mehrfach hintereinander
 * nicht bestätigt, bekommt Schicht-Infos ab dann sofort auch per E-Mail, bis wieder eine Bestätigung kommt.
 *
 * Zuerst die Abos sperren, dann die Zustellungen: Wer ein Abo löscht (z. B. beim Abmelden), sperrt in derselben
 * Reihenfolge. Sonst warteten beide aufeinander, und PostgreSQL bräche eine Seite ab. Abos, die gerade jemand anderes
 * ändert, kommen beim nächsten Durchgang an die Reihe (skip locked).
 */
export async function markMissedDeliveries(db: Database): Promise<number> {
  const result = await sql`
    with free as (
      select id from push_subscription where id in (
        select d.subscription_id from push_delivery d join notification n on n.id = d.notification_id
        where d.status = 'accepted' and n.ack_deadline_at <= now()
      )
      for update skip locked
    ), missed as (
      update push_delivery d set status = 'missed'
      from notification n
      where d.notification_id = n.id and d.status = 'accepted' and n.ack_deadline_at <= now()
        and (d.subscription_id is null or d.subscription_id in (select id from free))
      returning d.subscription_id
    ), counted as (
      select subscription_id, count(*)::int as n from missed where subscription_id is not null group by subscription_id
    )
    update push_subscription s set consecutive_unacked = s.consecutive_unacked + c.n
    from counted c where s.id = c.subscription_id
  `.execute(db)
  return Number(result.numAffectedRows ?? 0)
}

export interface SubscriptionInput {
  endpoint: string
  p256dh: string
  auth: string
  installationId: string
}

/**
 * Speichert das Push-Abo dieses Geräts und löscht ersetzte Abos derselben App-Installation in diesem Konto.
 * Ein Abo, das der Push-Dienst schon als erloschen gemeldet hat, lehnt der Server ab: Manche Browser geben es trotzdem
 * weiter aus (Mozilla-Bug 1486010, offen und unbestätigt). Die App meldet es dann im Browser ab.
 *
 * `authorize` läuft zuerst in derselben Transaktion und bricht sie ab, wenn die Person nicht mehr angemeldet ist.
 */
export async function saveSubscription(
  db: Database,
  userId: string,
  input: SubscriptionInput,
  authorize?: (trx: Database) => Promise<void>,
): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await authorize?.(trx)
    await trx
      .insertInto('push_subscription')
      .values({
        user_id: userId,
        endpoint: input.endpoint,
        p256dh: input.p256dh,
        auth: input.auth,
        installation_id: input.installationId,
        last_seen_at: sql<string>`now()`,
      })
      .onConflict((oc) =>
        oc.column('endpoint').doUpdateSet({
          user_id: userId,
          p256dh: input.p256dh,
          auth: input.auth,
          installation_id: input.installationId,
          failure_count: 0,
          first_rejected_at: null,
          consecutive_unacked: 0,
          last_error: null,
          last_seen_at: sql<string>`now()`,
        }),
      )
      .execute()
    // Erst nach dem Eintragen prüfen: Meldet der Push-Dienst das Abo gerade als erloschen, wartet die Anweisung oben
    // auf das Löschen in recordResult(), und der Eintrag in der Liste ist hier schon zu sehen.
    const gone = await trx
      .selectFrom('push_endpoint_gone')
      .select('subscription_hash')
      .where('subscription_hash', '=', goneHash(input))
      .executeTakeFirst()
    if (gone) throw new ApiError(409, 'push_endpoint_gone')
    // Nur eigene Zeilen: Die Kennung kommt vom Client, mit einer fremden ließe sich sonst das Abo eines anderen
    // Kontos löschen. Ein altes Abo eines anderen Kontos auf demselben Gerät bleibt stehen, bis der Push-Dienst es
    // als abgemeldet meldet (404/410).
    await trx
      .deleteFrom('push_subscription')
      .where('user_id', '=', userId)
      .where('installation_id', '=', input.installationId)
      .where('endpoint', '!=', input.endpoint)
      .execute()
    // Begrenzen: die ältesten Abos derselben Person fallen weg.
    await sql`
      delete from push_subscription where id in (
        select id from push_subscription where user_id = ${userId}
        order by coalesce(last_seen_at, created_at) desc offset ${MAX_SUBSCRIPTIONS_PER_USER}
      )
    `.execute(trx)
  })
}
