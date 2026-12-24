import { sql } from 'kysely'
import type { Database } from '../../db/index.js'
import {
  AUTO_GENERATED,
  isPermanentMailError,
  type Mailer,
  UnconfirmedMailError,
  withoutAddresses,
} from '../../lib/mailer.js'
import { type PushOutcome, pushTopic } from '../../lib/push.js'
import { type PushContext, sendPushToUser } from '../push/service.js'
import { type EmailReason, type NotificationKind, renderNotification, type ShiftSnapshot } from './content.js'

/**
 * Zustellung von Benachrichtigungen (LH-F-50 bis LH-F-52).
 *
 * Ablauf je Benachrichtigung:
 * 1. Push an alle Geräte der Person, genau einmal.
 * 2. Hat ein Push-Dienst angenommen, wartet der Server bis zur Frist auf die Bestätigung des Geräts. „Angenommen“
 *    heißt nämlich nicht „angezeigt“ (RFC 8030, Abschnitt 5). Mit Bestätigung ist die Benachrichtigung erledigt.
 * 3. E-Mail, wenn Push nicht angenommen wurde (kein Abo, abgelehnt), die Bestätigung ausbleibt, die Geräte zuletzt
 *    mehrfach nicht bestätigt haben, es eine Notfall-Einteilung ist, die Zeit bis zum Schichtbeginn oder Ablauf nicht
 *    zum Warten reicht oder die Person im Profil „immer auch per E-Mail“ gewählt hat (LH-F-52). Die Gründe stehen in
 *    content.ts.
 * 4. Scheitert die E-Mail vorübergehend, folgt ein neuer Versuch mit wachsendem Abstand, solange die Benachrichtigung
 *    gilt und die Mail nicht vielleicht schon mehrfach angekommen ist. Bestätigt das Gerät in der Zwischenzeit doch
 *    noch, entfällt die E-Mail, außer die Person wollte sie ohnehin oder es ist eine Notfall-Einteilung.
 *
 * Wer zustellt, übernimmt immer nur eine Zeile mit einer kurzen Sperrfrist (lease) und stellt sie zu, bevor er die
 * nächste übernimmt. Die Sperrfrist beginnt also erst, wenn die Zeile an der Reihe ist. So stellen auch mehrere
 * Server-Prozesse jede Benachrichtigung nur einmal zu, etwa alter und neuer Prozess bei einem Update.
 * Der Push ist auf 15 Sekunden begrenzt (lib/push.ts). Bei der E-Mail begrenzen die Zeitlimits in lib/mailer.ts den
 * Verbindungsaufbau und den Leerlauf, eine feste Obergrenze für die ganze Mail gibt es nicht.
 * Dauert eine Zeile doch länger als die Sperrfrist oder stürzt ein Prozess mitten im Versand ab, versucht es ein
 * anderer Prozess nach Ablauf der Sperrfrist erneut. Push oder Mail können dann doppelt ankommen. Dasselbe gilt, wenn
 * die Datenbank genau zwischen dem Versand und dem Speichern des Ergebnisses ausfällt.
 */

export interface NotifyDeps {
  db: Database
  mailer: Mailer
  push: PushContext
  /** Frist in Minuten, in der ein Gerät eine Push-Nachricht bestätigen muss */
  ackMinutes: number
  publicUrl: string
  log: (msg: string, err?: unknown) => void
}

/**
 * Höchstzahl der Zustellversuche für Benachrichtigungen ohne Ablauf, danach gilt die E-Mail als gescheitert.
 * Mit Ablauf versucht es der Server bis dahin: Auch nach einem langen Ausfall des Mailservers soll eine Nachricht noch
 * ankommen, die weiter gilt. Ausnahme: maybeDeliveredOftenEnough().
 */
export const MAX_ATTEMPTS = 6
/** Abstand zum nächsten Versuch nach dem 1., 2., … gescheiterten Versuch, in Minuten. Danach bleibt es beim letzten. */
const RETRY_MINUTES = [1, 5, 15, 30, 60]
/** Sperrfrist, während ein Prozess eine Benachrichtigung zustellt. */
const LEASE_MINUTES = 5
/** So lange übernimmt ein Durchgang neue Zeilen. Danach beginnt der nächste, der auch neue Erinnerungen plant (jobs.ts). */
const PASS_MS = 30_000
/**
 * Erledigte Benachrichtigungen werden nach dieser Frist gelöscht (Speicherbegrenzung, DSGVO Art. 5 Abs. 1 lit. e).
 * Vorschlag, mit der Datenschutzerklärung des Vereins abzustimmen.
 */
export const RETENTION_DAYS = 90
/** Frist für die Bestätigung der Test-Benachrichtigung, kürzer, damit das Ergebnis schnell da ist. */
const TEST_ACK_MINUTES = 2
/**
 * So viel Zeit soll nach der Bestätigungsfrist bis zum Schichtbeginn oder Ablauf mindestens bleiben, damit die
 * Ersatz-E-Mail noch rechtzeitig rausgeht und nach einem vorübergehenden Mailfehler ein zweiter Versuch möglich ist
 * (der erste Abstand in RETRY_MINUTES ist eine Minute).
 */
const MAIL_MARGIN_MS = 2 * 60_000

export type { EmailReason } from './content.js'

export interface EnqueueInput {
  userId: string
  kind: NotificationKind
  data?: ShiftSnapshot | Record<string, never>
  /** Gleicher Schlüssel = keine zweite Benachrichtigung */
  dedupeKey?: string
  /** Nach diesem Zeitpunkt nicht mehr zustellen */
  expiresAt?: string | null
}

/** Legt eine Benachrichtigung in den Ausgangskorb. Gibt null zurück, wenn es sie mit diesem Schlüssel schon gibt. */
export async function enqueueNotification(db: Database, input: EnqueueInput): Promise<string | null> {
  const row = await db
    .insertInto('notification')
    .values({
      user_id: input.userId,
      kind: input.kind,
      data: JSON.stringify(input.data ?? {}),
      dedupe_key: input.dedupeKey ?? null,
      expires_at: input.expiresAt ?? null,
    })
    .onConflict((oc) => oc.column('dedupe_key').doNothing())
    .returning('id')
    .executeTakeFirst()
  return row?.id ?? null
}

/** Angaben zu einer Einteilung und ihrer Schicht, wie sie gerade in der Datenbank stehen. */
export async function loadShiftSnapshot(
  db: Database,
  assignmentId: string,
): Promise<
  (ShiftSnapshot & { status: string; userId: string; checkedInAt: string | null; decidedAt: string | null }) | null
> {
  const row = await db
    .selectFrom('shift_assignment as x')
    .innerJoin('shift as s', 's.id', 'x.shift_id')
    .innerJoin('area as a', 'a.id', 's.area_id')
    .select([
      'x.id as assignmentId',
      'x.status',
      'x.user_id as userId',
      'x.checked_in_at as checkedInAt',
      'x.decided_at as decidedAt',
      's.id as shiftId',
      's.title as shiftTitle',
      's.starts_at as startsAt',
      's.ends_at as endsAt',
      'a.name as areaName',
      'a.meeting_point as meetingPoint',
    ])
    .where('x.id', '=', assignmentId)
    .executeTakeFirst()
  return row ?? null
}

/**
 * Plant Erinnerungen für bestätigte Einteilungen, deren Schicht in den nächsten `leadMinutes` beginnt.
 * Keine Erinnerung, wenn die Person schon eingecheckt ist oder die Einteilung erst innerhalb dieses Zeitfensters entstand
 * oder freigegeben wurde: Dann weiß die Person Bescheid, und Einteilungen durch die Orga und Freigaben haben eine eigene
 * Benachrichtigung.
 *
 * Wird eine Schicht verschoben, gibt es für die neue Zeit eine neue Erinnerung (Schlüssel mit Startzeit), aber mit zwei
 * Ausnahmen: wenn die Einteilung jünger ist als der Vorlauf vor der neuen Zeit, und wenn die Schicht auf eine Zeit
 * zurückgelegt wird, für die es schon eine Erinnerung gab. Eine eigene Nachricht über die Verschiebung gibt es noch
 * nicht. Sie gehört zur Verwaltung durch die Orga, bis dahin verschiebt die App keine Schichten.
 */
export async function scheduleShiftReminders(db: Database, leadMinutes: number): Promise<number> {
  if (leadMinutes <= 0) return 0
  const lead = sql`make_interval(mins => ${leadMinutes})`
  const result = await sql`
    insert into notification (user_id, kind, data, dedupe_key, expires_at)
    select x.user_id, 'shift_reminder',
      jsonb_build_object('assignmentId', x.id, 'startsAt', s.starts_at),
      'shift_reminder:' || x.id || ':' || extract(epoch from s.starts_at)::bigint,
      s.starts_at
    from shift_assignment x
    join shift s on s.id = x.shift_id
    join area a on a.id = s.area_id
    join festival f on f.id = a.festival_id and f.is_active
    where x.status = 'confirmed'
      and s.starts_at > now()
      and s.starts_at <= now() + ${lead}
      and x.checked_in_at is null
      and greatest(x.created_at, x.decided_at) <= s.starts_at - ${lead}
    on conflict (dedupe_key) do nothing
  `.execute(db)
  return Number(result.numAffectedRows ?? 0)
}

/** Löscht erledigte Benachrichtigungen und die Hashes erloschener Push-Abos nach Ablauf der Frist. */
export async function deleteOldNotifications(db: Database, days = RETENTION_DAYS): Promise<number> {
  await db
    .deleteFrom('push_endpoint_gone')
    .where('gone_at', '<', sql<string>`now() - make_interval(days => ${days})`)
    .execute()
  const result = await db
    .deleteFrom('notification')
    .where('done_at', '<', sql<string>`now() - make_interval(days => ${days})`)
    .executeTakeFirst()
  return Number(result.numDeletedRows)
}

interface ClaimedRow {
  id: string
  user_id: string
  kind: NotificationKind
  data: Record<string, unknown>
  expires_at: string | null
  attempts: number
  push_result: PushOutcome | 'skipped' | null
  email_reason: EmailReason | null
  push_acked_at: string | null
  last_error: string | null
}

/**
 * Übernimmt die nächste fällige Benachrichtigung mit Sperrfrist. Mit `id` nur diese eine.
 * Zuerst kommen Nachrichten, für die noch kein Push versucht wurde: Bei gestörtem Mailserver warten sie sonst hinter den
 * Wiederholungen der Mails. In beiden Gruppen haben Notfall-Einteilungen (LH-F-26) Vorrang, damit sie nicht hinter einem
 * Stau anderer Nachrichten warten. Die Bedingung dafür entspricht isUrgent().
 */
async function claimNext(db: Database, id?: string): Promise<ClaimedRow | null> {
  const { rows } = await sql<ClaimedRow>`
    update notification
    set attempts = attempts + 1, next_attempt_at = now() + make_interval(mins => ${LEASE_MINUTES})
    where id = (
      select id from notification
      where done_at is null and next_attempt_at <= now() ${id ? sql`and id = ${id}` : sql``}
      order by (push_result is null) desc, (kind = 'assignment_added' and data->>'source' = 'emergency') desc,
        next_attempt_at
      limit 1
      for update skip locked
    )
    returning id, user_id, kind, data, expires_at, attempts, push_result, email_reason, push_acked_at, last_error
  `.execute(db)
  return rows[0] ?? null
}

/**
 * Stellt die fälligen Benachrichtigungen nacheinander zu. Gibt die Zahl der bearbeiteten zurück.
 * Nach `maxMs` oder sobald `shouldStop` zutrifft, kommt keine neue Zeile mehr dazu. Der Rest folgt im nächsten Durchgang.
 */
export async function processDueNotifications(
  deps: NotifyDeps,
  { maxMs = PASS_MS, shouldStop = () => false }: { maxMs?: number; shouldStop?: () => boolean } = {},
): Promise<number> {
  const end = Date.now() + maxMs
  let total = 0
  while (!shouldStop() && Date.now() < end) {
    const row = await claimNext(deps.db)
    if (!row) break
    await deliverSafely(deps, row)
    total += 1
  }
  return total
}

export interface DeliveryResult {
  push: PushOutcome | 'skipped' | null
  /** pending = Push angenommen, die Bestätigung des Geräts steht noch aus */
  email: 'sent' | 'not_needed' | 'failed' | 'skipped' | 'retry' | 'pending'
}

/** Stellt genau diese Benachrichtigung sofort zu, wenn sie fällig ist (z. B. die Test-Benachrichtigung). */
export async function deliverNow(deps: NotifyDeps, id: string): Promise<DeliveryResult | null> {
  const row = await claimNext(deps.db, id)
  return row ? deliverSafely(deps, row) : null
}

async function deliverSafely(deps: NotifyDeps, row: ClaimedRow): Promise<DeliveryResult> {
  try {
    return await deliver(deps, row)
  } catch (err) {
    // Unerwarteter Fehler (z. B. Datenbank): erneut versuchen wie nach einem Mailfehler. Lässt sich auch das nicht
    // speichern, ist die Zeile nach der Sperrfrist wieder fällig.
    deps.log(`Benachrichtigung ${row.id} nicht zugestellt`, err)
    const outcome = canRetry(row)
      ? retryLater(deps.db, row, row.push_result, err)
      : finish(deps.db, row.id, row.push_result ?? 'skipped', 'failed', errorMessage(err))
    return outcome.catch(() => ({ push: row.push_result, email: 'retry' as const }))
  }
}

function errorMessage(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 500)
}

function canRetry(row: ClaimedRow): boolean {
  return row.expires_at !== null || row.attempts < MAX_ATTEMPTS
}

/**
 * Der Mailserver hat die Mail ein weiteres Mal ganz bekommen, die Annahme aber nicht bestätigt. Vielleicht kommt jeder
 * Versuch an. Dann nach der Höchstzahl aufhören, auch wenn die Benachrichtigung noch gilt: Sonst bekäme die Person
 * dieselbe Mail bis zum Ablauf jede Stunde. Der Vergleich mit dem vorigen Fehler verhindert, dass nach einem langen
 * Ausfall schon die erste langsame Antwort die Benachrichtigung beendet.
 */
function maybeDeliveredOftenEnough(row: ClaimedRow, err: unknown): boolean {
  return err instanceof UnconfirmedMailError && row.attempts >= MAX_ATTEMPTS && row.last_error === errorMessage(err)
}

/**
 * Bis wann eine Nachricht nützt, in Millisekunden: bis zum Schichtbeginn. Hat die Schicht schon begonnen, zählt nur der
 * Ablauf. Ohne beides unbegrenzt.
 */
function usefulUntil(row: ClaimedRow, startsAt: unknown): number {
  const expires = row.expires_at ? new Date(row.expires_at).getTime() : Number.POSITIVE_INFINITY
  const starts = typeof startsAt === 'string' ? new Date(startsAt).getTime() : 0
  return starts > Date.now() ? Math.min(starts, expires) : expires
}

/**
 * Plant den nächsten Versuch. Der Abstand wächst nach RETRY_MINUTES, beträgt aber höchstens ein Viertel der Zeit, die
 * die Nachricht noch nützt (mindestens eine Minute). Sonst läge der nächste Versuch kurz vor oder erst nach dem
 * Schichtbeginn, obwohl der Mailserver vielleicht längst wieder läuft. Es zählt die Uhr der Datenbank, weil auch
 * claimNext() sie nutzt.
 *
 * Wartet die Zeile in der Datenbank schon auf die Bestätigung, obwohl das Push-Ergebnis hier nicht bekannt ist, bleibt
 * sie, wie sie ist: Dann wurde das Ergebnis noch gespeichert, nur die Antwort ging verloren, und next_attempt_at steht
 * auf der Bestätigungsfrist. Steht der Grund für die E-Mail schon fest, wartet sie auf nichts.
 */
async function retryLater(
  db: Database,
  row: ClaimedRow,
  push: DeliveryResult['push'],
  err: unknown,
): Promise<DeliveryResult> {
  const planned = RETRY_MINUTES[Math.min(row.attempts, RETRY_MINUTES.length) - 1] ?? 60
  const left = (usefulUntil(row, row.data.startsAt) - Date.now()) / 60_000
  const minutes = Math.min(planned, Math.max(1, left / 4))
  await db
    .updateTable('notification')
    .set({
      next_attempt_at: sql<string>`now() + make_interval(secs => ${minutes * 60})`,
      last_error: errorMessage(err),
    })
    .where('id', '=', row.id)
    .where('done_at', 'is', null)
    .where(sql<boolean>`(push_result is not distinct from ${push} or email_reason is not null)`)
    .execute()
  return { push, email: 'retry' }
}

/**
 * Schließt eine Benachrichtigung ab. Ist sie schon erledigt, bleibt der gespeicherte Stand: Eine Bestätigung des
 * Geräts kann sie abgeschlossen haben, während dieser Prozess noch an ihr arbeitete.
 */
async function finish(
  db: Database,
  id: string,
  push: DeliveryResult['push'],
  email: Exclude<DeliveryResult['email'], 'retry' | 'pending'>,
  error: string | null = null,
): Promise<DeliveryResult> {
  await db
    .updateTable('notification')
    .set({ push_result: push, email_result: email, last_error: error, done_at: new Date().toISOString() })
    .where('id', '=', id)
    .where('done_at', 'is', null)
    .execute()
  return { push, email }
}

/** Prüft, ob die Benachrichtigung noch stimmt, und liefert die Angaben zur Schicht. null = nicht mehr zustellen. */
async function currentData(
  db: Database,
  row: ClaimedRow,
): Promise<{ data: ShiftSnapshot | Record<string, never> } | { skip: string }> {
  if (row.kind === 'test') return { data: {} }
  const stored = row.data as unknown as ShiftSnapshot
  if (row.kind === 'shift_reminder') {
    const now = await loadShiftSnapshot(db, stored.assignmentId)
    if (now?.status !== 'confirmed' || now.userId !== row.user_id) return { skip: 'assignment_inactive' }
    if (now.checkedInAt) return { skip: 'checked_in' }
    // Schicht verschoben: Für die neue Zeit gibt es eine eigene Erinnerung.
    if (new Date(now.startsAt).getTime() !== new Date(stored.startsAt).getTime()) return { skip: 'shift_moved' }
    return { data: now }
  }
  if (row.kind === 'assignment_added' || row.kind === 'assignment_approved') {
    // Inzwischen wieder ausgetragen oder die Freigabe zurückgenommen: Die Nachricht wäre falsch.
    const now = await loadShiftSnapshot(db, stored.assignmentId)
    if (now?.status !== 'confirmed') return { skip: 'assignment_inactive' }
    // Freigabe zurückgenommen und neu erteilt: Über die neue gibt es eine eigene Nachricht.
    if (stored.decidedAt && stored.decidedAt !== now.decidedAt) return { skip: 'decided_again' }
    // Die Schicht kann inzwischen verschoben sein. Wer eingeteilt hat, steht nur in den Angaben zum Ereignis.
    return { data: { ...now, source: stored.source } }
  }
  if (row.kind === 'assignment_reopened') {
    const now = await loadShiftSnapshot(db, stored.assignmentId)
    // Inzwischen neu entschieden: Darüber gibt es eine eigene Nachricht.
    if (now?.status !== 'pending_approval') return { skip: 'assignment_inactive' }
    // Nur nötig, wenn die Person zuletzt eine Zusage bekommen hat. Nicht die eigene Zeile ansehen: Nach einem Push ohne
    // Bestätigung steht dort auch schon „sent“, und die Ersatz-E-Mail fiele aus.
    const last = await db
      .selectFrom('notification')
      .select('kind')
      .where('kind', 'in', ['assignment_approved', 'assignment_reopened'])
      .where('id', '<>', row.id)
      .where('user_id', '=', row.user_id)
      .where(sql<boolean>`data->>'assignmentId' = ${stored.assignmentId}`)
      .where((eb) => eb.or([eb('push_result', '=', 'sent'), eb('email_result', '=', 'sent')]))
      .orderBy('created_at', 'desc')
      .limit(1)
      .executeTakeFirst()
    return last?.kind === 'assignment_approved' ? { data: now } : { skip: 'not_announced' }
  }
  // Ausgetragen oder abgelehnt, aber inzwischen wieder in derselben Schicht: Die Nachricht wäre überholt, und die Person
  // hielte sich für ausgetragen.
  const again = await db
    .selectFrom('shift_assignment')
    .select('id')
    .where('shift_id', '=', stored.shiftId)
    .where('user_id', '=', row.user_id)
    .where('id', '<>', stored.assignmentId)
    .where('status', '<>', 'cancelled')
    .executeTakeFirst()
  return again ? { skip: 'assigned_again' } : { data: stored }
}

/** Dringend: Notfall-Einteilung (LH-F-26). Dann Push und E-Mail gleichzeitig, ohne auf die Bestätigung zu warten. */
function isUrgent(row: ClaimedRow): boolean {
  return row.kind === 'assignment_added' && (row.data as { source?: string }).source === 'emergency'
}

/** TTL, Dringlichkeit und Topic für den Push-Dienst (RFC 8030, Abschnitte 5.2 bis 5.4). */
function pushOptions(row: ClaimedRow, data: ShiftSnapshot | Record<string, never>) {
  const now = Date.now()
  const expires = row.expires_at ? new Date(row.expires_at).getTime() : now + 86400_000
  // Nie TTL 0: Ein Gerät ohne Empfang auf dem Gelände bekäme die Nachricht sonst nie. Höchstens 28 Tage (Grenze bei FCM).
  const ttl = Math.min(2_419_200, Math.max(300, Math.round((expires - now) / 1000)))
  const startsAt = 'startsAt' in data && data.startsAt ? new Date(data.startsAt).getTime() : null
  const soon = startsAt !== null && startsAt - now < 48 * 3600_000
  const urgency: 'normal' | 'high' =
    row.kind === 'test' || row.kind === 'shift_reminder' || isUrgent(row) || soon ? 'high' : 'normal'
  // Eigene Topics für Erinnerung und Änderungen, damit eine Änderung keine Erinnerung verdrängt und umgekehrt.
  const assignmentId = 'assignmentId' in data ? data.assignmentId : null
  const topic = assignmentId
    ? pushTopic(`${row.kind === 'shift_reminder' ? 'reminder' : 'assignment'}:${assignmentId}`)
    : undefined
  return { ttl, urgency, topic }
}

function ackWindowMs(row: ClaimedRow, ackMinutes: number): number {
  return (row.kind === 'test' ? TEST_ACK_MINUTES : ackMinutes) * 60_000
}

/**
 * Zu knapp zum Warten: Bis zum Schichtbeginn oder bis zum Ablauf bleibt weniger als die Bestätigungsfrist und die Zeit
 * für die Ersatz-E-Mail. Dann gehen Push und E-Mail sofort zusammen raus. Sonst käme die E-Mail erst kurz vor oder nach
 * dem Beginn, etwa bei einer Erinnerung oder einer Einteilung wenige Minuten vorher.
 */
function isShortNotice(row: ClaimedRow, data: ShiftSnapshot | Record<string, never>, ackMinutes: number): boolean {
  const end = usefulUntil(row, 'startsAt' in data ? data.startsAt : null)
  return end - Date.now() < ackWindowMs(row, ackMinutes) + MAIL_MARGIN_MS
}

/**
 * Bis wann die Geräte den Push bestätigen müssen. Wartet der Server auf die Bestätigung, ist das immer die volle
 * Frist (isShortNotice schließt knappe Fälle vorher aus). Geht die E-Mail ohnehin sofort raus, entscheidet die Frist
 * nur noch, ab wann eine unbestätigte Zustellung als verpasst zählt. Sie endet dann spätestens eine Minute vor dem
 * Ablauf, aber nie früher als in einer Minute.
 */
function ackDeadline(row: ClaimedRow, ackMinutes: number): string {
  const now = Date.now()
  let deadline = now + ackWindowMs(row, ackMinutes)
  if (row.expires_at) deadline = Math.min(deadline, Math.max(now + 60_000, new Date(row.expires_at).getTime() - 60_000))
  return new Date(deadline).toISOString()
}

async function deliver(deps: NotifyDeps, row: ClaimedRow): Promise<DeliveryResult> {
  const { db } = deps
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    // War vorher ein Versuch gescheitert, bleibt dessen Fehler stehen: Er erklärt, warum nichts ankam.
    if (row.last_error) {
      deps.log(`Benachrichtigung ${row.id} abgelaufen, letzter Fehler: ${withoutAddresses(row.last_error)}`)
    }
    return finish(db, row.id, row.push_result ?? 'skipped', 'skipped', row.last_error ?? 'expired')
  }
  const user = await db
    .selectFrom('app_user')
    .select(['email', 'notify_email'])
    .where('id', '=', row.user_id)
    .executeTakeFirst()
  if (!user) return finish(db, row.id, row.push_result ?? 'skipped', 'skipped', 'user_deleted')

  const current = await currentData(db, row)
  if ('skip' in current) return finish(db, row.id, row.push_result ?? 'skipped', 'skipped', current.skip)

  const content = renderNotification(row.kind, current.data, { publicUrl: deps.publicUrl })

  let push = row.push_result
  let reason = row.email_reason
  let acked = row.push_acked_at !== null
  if (push === null) {
    // 1. Push, genau einmal je Benachrichtigung. Hat ein Gerät ihn schon bestätigt, ließ sich nach dem Versand nur das
    // Ergebnis nicht speichern. Dann nicht noch einmal senden.
    const result = acked
      ? { outcome: 'sent' as const, unreliable: false, ttlShortened: false }
      : await sendPushToUser(deps.push, row.user_id, {
          notificationId: row.id,
          message: content.push,
          ...pushOptions(row, current.data),
        }).catch((err) => {
          deps.log(`Push für Benachrichtigung ${row.id} gescheitert`, err)
          return { outcome: 'failed' as const, unreliable: false, ttlShortened: false }
        })
    push = result.outcome
    if (user.notify_email === 'always') reason = 'always'
    else if (isUrgent(row)) reason = 'urgent'
    else if (push !== 'sent') reason = 'push_not_accepted'
    else if (result.unreliable || result.ttlShortened) reason = 'push_unreliable'
    else if (isShortNotice(row, current.data, deps.ackMinutes)) reason = 'short_notice'
    const deadline = push === 'sent' ? ackDeadline(row, deps.ackMinutes) : null
    const updated = await db
      .updateTable('notification')
      .set({
        push_result: push,
        email_reason: reason,
        ack_deadline_at: deadline,
        // Beim Warten auf die Bestätigung zählen die Versuche danach nur noch für die E-Mail.
        ...(reason === null && deadline ? { next_attempt_at: deadline, attempts: 0 } : {}),
      })
      .where('id', '=', row.id)
      .returning('push_acked_at')
      .executeTakeFirst()
    // Die Bestätigung kann schon da sein, wenn das Gerät schneller war als diese Zeile.
    acked = Boolean(updated?.push_acked_at)
    // 2. Auf die Bestätigung warten.
    if (reason === null && !acked) return { push, email: 'pending' }
  } else if (reason === null && !acked) {
    // Wieder fällig heißt: Die Frist ist abgelaufen, denn next_attempt_at stand genau auf ihr.
    // Die Bestätigung kann eingetroffen sein, nachdem diese Zeile übernommen wurde. Deshalb gilt der Stand in der
    // Datenbank und nicht die Kopie von der Übernahme: Nur ohne Bestätigung wird die Benachrichtigung zur E-Mail.
    reason = push === 'sent' ? 'no_ack' : 'push_not_accepted'
    const unacked = await db
      .updateTable('notification')
      .set({ email_reason: reason })
      .where('id', '=', row.id)
      .where('push_acked_at', 'is', null)
      .where('done_at', 'is', null)
      .returning('id')
      .executeTakeFirst()
    if (!unacked) acked = true
  }
  // Bestätigt, auch während des Push-Versands oder zwischen zwei Mailversuchen: keine E-Mail, außer sie gehört dazu.
  // Der Push gilt dann als zugestellt, auch wenn die Antwort des Push-Dienstes ausblieb.
  if (reason === null || (acked && reason !== 'always' && reason !== 'urgent')) {
    return finish(db, row.id, acked ? 'sent' : push, 'not_needed')
  }

  // 3. E-Mail (LH-F-52). Sie nennt den Grund, der jetzt feststeht.
  const mail = content.mail(reason)
  try {
    await deps.mailer.send({ to: user.email, subject: mail.subject, text: mail.text, headers: AUTO_GENERATED })
    return finish(db, row.id, push, 'sent')
  } catch (err) {
    // Nur den Text protokollieren: Das Fehlerobjekt von nodemailer enthält die Adresse des Empfängers.
    const message = withoutAddresses(errorMessage(err))
    if (isPermanentMailError(err) || !canRetry(row) || maybeDeliveredOftenEnough(row, err)) {
      deps.log(`E-Mail für Benachrichtigung ${row.id} endgültig gescheitert: ${message}`)
      return finish(db, row.id, push, 'failed', errorMessage(err))
    }
    // 4. Vorübergehender Fehler: später erneut, aber nicht nach Ablauf. Protokolliert wird nur der erste Fehler je
    // Benachrichtigung. Das reicht, um einen Ausfall des Mailservers gleich zu bemerken, ohne das Protokoll zu füllen.
    if (!row.last_error) {
      deps.log(
        `E-Mail für Benachrichtigung ${row.id} beim ${row.attempts}. Versuch gescheitert, wird wiederholt: ${message}`,
      )
    }
    return retryLater(db, row, push, err)
  }
}
