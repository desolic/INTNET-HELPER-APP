import { randomUUID } from 'node:crypto'
import { sql } from 'kysely'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from '../src/app.js'
import type { Database } from '../src/db/index.js'
import { UnconfirmedMailError } from '../src/lib/mailer.js'
import { pushTopic, type TransportResult } from '../src/lib/push.js'
import { formatShiftTime, renderNotification } from '../src/modules/notify/content.js'
import { notifyDeps, startNotificationJobs } from '../src/modules/notify/jobs.js'
import {
  deleteOldNotifications,
  enqueueNotification,
  loadShiftSnapshot,
  MAX_ATTEMPTS,
  processDueNotifications,
  scheduleShiftReminders,
} from '../src/modules/notify/service.js'
import {
  acknowledgeDelivery,
  DELETE_AFTER_REJECTIONS,
  markMissedDeliveries,
  saveSubscription,
  UNRELIABLE_AFTER,
} from '../src/modules/push/service.js'
import {
  createArea,
  createFestival,
  createShift,
  hoursFromNow,
  registerUser,
  useTestApp,
  waitForLocks,
} from './helpers.js'
import { ACCEPTED, ackIdOf, addDevice, createFakePush } from './push-fake.js'

const push = createFakePush()
const ctx = useTestApp({ pushTransport: push.transport })
beforeEach(() => push.reset())
afterEach(() => vi.restoreAllMocks())

/** Festival, Bereich mit Treffpunkt und eine Person mit bestätigter Einteilung in eine Schicht. */
async function setup(opts: { startsInHours?: number; assignedHoursAgo?: number; status?: string } = {}) {
  // Mehrere Aufrufe in einem Test teilen sich Festival und Bereich.
  const festival =
    (await ctx.db.selectFrom('festival').selectAll().where('is_active', '=', true).executeTakeFirst()) ??
    (await createFestival(ctx.db))
  const area =
    (await ctx.db.selectFrom('area').selectAll().where('festival_id', '=', festival.id).executeTakeFirst()) ??
    (await createArea(ctx.db, festival.id, 'Hauptbar'))
  await ctx.db.updateTable('area').set({ meeting_point: 'Bar-Container' }).where('id', '=', area.id).execute()
  const start = opts.startsInHours ?? 1.5
  const shift = await createShift(ctx.db, area.id, {
    starts_at: hoursFromNow(start),
    ends_at: hoursFromNow(start + 2),
  })
  const user = await registerUser(ctx.app)
  const assignment = await ctx.db
    .insertInto('shift_assignment')
    .values({
      shift_id: shift.id,
      user_id: user.id,
      status: opts.status ?? 'confirmed',
      source: 'self',
      created_at: hoursFromNow(-(opts.assignedHoursAgo ?? 24)),
    })
    .returningAll()
    .executeTakeFirstOrThrow()
  return { festival, area, shift, user, assignment }
}

const deliverDue = () => processDueNotifications(notifyDeps(ctx.app))

/** Wie deliverDue, gibt aber zurück, was dabei im Protokoll landet. */
async function deliverDueWithLog(): Promise<string[]> {
  const lines: string[] = []
  await processDueNotifications({
    ...notifyDeps(ctx.app),
    log: (msg, err) => lines.push(err instanceof Error ? `${msg}: ${err.message}` : msg),
  })
  return lines
}

/** Die Wartezeit bis zum nächsten Versuch überspringen, bei allen Benachrichtigungen. */
const makeDue = () =>
  ctx.db
    .updateTable('notification')
    .set({ next_attempt_at: hoursFromNow(-1) })
    .execute()

/** Mailserver nicht erreichbar, wie nodemailer es meldet. */
const mailServerDown = () =>
  Object.assign(new Error('connect ETIMEDOUT'), { code: 'ESOCKET', command: 'CONN', originalCode: 'ETIMEDOUT' })

async function notifications() {
  return ctx.db.selectFrom('notification').selectAll().orderBy('created_at').execute()
}

/** Minuten von jetzt bis zu einem Zeitpunkt aus der Datenbank, gerundet auf Zehntel. */
const minutesUntil = (time: string | null | undefined) =>
  Math.round((new Date(time ?? 0).getTime() - Date.now()) / 6_000) / 10

/** Frist für die Bestätigung ablaufen lassen. */
async function passAckDeadline() {
  await ctx.db
    .updateTable('notification')
    .set({ ack_deadline_at: hoursFromNow(-0.01) })
    .where('ack_deadline_at', 'is not', null)
    .execute()
  await ctx.db
    .updateTable('notification')
    .set({ next_attempt_at: hoursFromNow(-0.01) })
    .where('done_at', 'is', null)
    .execute()
}

/**
 * Dieselbe Datenbank, nur läuft nach ihrer ersten Abfrage einmal `event`. Damit lässt sich nachstellen, was zwischen
 * zwei Schritten der Zustellung von außen passiert, etwa eine Bestätigung direkt nach der Übernahme der Zeile.
 */
function dbWithEventAfterFirstQuery(event: () => Promise<unknown>): Database {
  let happened = false
  return ctx.db.withPlugin({
    transformQuery: (args) => args.node,
    transformResult: async (args) => {
      if (!happened) {
        happened = true
        await event()
      }
      return args.result
    },
  })
}

describe('Inhalt der Benachrichtigungen', () => {
  it('zeigt Zeiten in der Festival-Zeitzone', () => {
    expect(formatShiftTime('2027-08-13T16:00:00Z', '2027-08-13T18:00:00Z')).toBe(
      'Freitag, 13. August 2027, 18:00–20:00 Uhr',
    )
  })

  const data = {
    assignmentId: 'a1',
    shiftId: 1,
    areaName: 'Hauptbar',
    shiftTitle: 'Erste Schicht',
    startsAt: '2027-08-13T16:00:00Z',
    endsAt: '2027-08-13T18:00:00Z',
    meetingPoint: 'Bar-Container',
  }
  const context = { publicUrl: 'https://helfer.example.org' }

  it('nennt Bereich, Zeit, Treffpunkt und den Grund für die E-Mail', () => {
    const reminder = renderNotification('shift_reminder', data, { publicUrl: 'https://helfer.example.org/' })
    const fallback = reminder.mail('no_ack')
    expect(fallback.subject).toBe('Erinnerung: deine Schicht Fr., 13.08. 18:00 Uhr (Hauptbar)')
    expect(fallback.text).toContain('Hauptbar – Erste Schicht\nFreitag, 13. August 2027, 18:00–20:00 Uhr')
    expect(fallback.text).toContain('Treffpunkt: Bar-Container')
    expect(fallback.text).toContain('https://helfer.example.org/helfer\n')
    expect(fallback.text).toContain('keine Push-Mitteilungen eingerichtet sind oder sie nicht zugestellt werden')
    expect(fallback.text).toContain('Einstellungen: https://helfer.example.org/helfer/profil')
    expect(reminder.push).toMatchObject({ url: '/helfer', tag: 'assignment-a1' })
    expect(reminder.mail('push_not_accepted').text).toBe(fallback.text)
    expect(reminder.mail('push_unreliable').text).toBe(fallback.text)

    const always = renderNotification('assignment_added', { ...data, source: 'emergency' }, context).mail('always')
    expect(always.subject).toMatch(/^Dringend: /)
    expect(always.text).toContain('immer auch per E-Mail zu bekommen')
  })

  it('begründet die E-Mail bei einer dringenden Einteilung nicht mit fehlendem Push', () => {
    const mail = renderNotification('assignment_added', { ...data, source: 'emergency' }, context).mail('urgent')
    expect(mail.text).toContain('weil dringende Einteilungen immer auch per E-Mail kommen.')
    expect(mail.text).not.toContain('keine Push-Mitteilungen eingerichtet')
  })

  it('nennt die zu kurze Zeit als Grund, bei Erinnerungen bezogen auf den Schichtbeginn', () => {
    const reminder = renderNotification('shift_reminder', data, context).mail('short_notice')
    expect(reminder.text).toContain(
      'weil bis zum Schichtbeginn zu wenig Zeit bleibt, um auf die Empfangsbestätigung deines Geräts zu warten.',
    )
    const cancelled = renderNotification('assignment_cancelled', data, context).mail('short_notice')
    expect(cancelled.text).toContain(
      'weil zu wenig Zeit bleibt, um auf die Empfangsbestätigung deines Geräts zu warten.',
    )
    expect(cancelled.text).not.toContain('bis zum Schichtbeginn')
  })

  it('beginnt jede E-Mail mit einer Anrede ohne Namen', () => {
    for (const kind of ['shift_reminder', 'assignment_added', 'assignment_cancelled'] as const) {
      expect(renderNotification(kind, data, context).mail('always').text.startsWith('Hallo,\n\n')).toBe(true)
    }
    expect(renderNotification('test', {}, context).mail('always').text.startsWith('Hallo,\n\n')).toBe(true)
  })
})

describe('Erinnerung vor Schichtbeginn (LH-F-50)', () => {
  it('plant genau eine Erinnerung und schickt sie ohne Push per E-Mail', async () => {
    const { user, assignment } = await setup()
    expect(await scheduleShiftReminders(ctx.db, 120)).toBe(1)
    expect(await scheduleShiftReminders(ctx.db, 120)).toBe(0)

    expect(await deliverDue()).toBe(1)
    expect(ctx.mailer.sent).toHaveLength(1)
    const mail = ctx.mailer.sent[0]
    expect(mail?.to).toBe(user.email)
    expect(mail?.subject).toMatch(/^Erinnerung: deine Schicht .* \(Hauptbar\)$/)
    expect(mail?.text).toContain('Treffpunkt: Bar-Container')
    expect(mail?.headers).toEqual({ 'Auto-Submitted': 'auto-generated' })
    expect(push.calls).toHaveLength(0)

    const [n] = await notifications()
    expect(n).toMatchObject({
      kind: 'shift_reminder',
      push_result: 'no_subscription',
      email_result: 'sent',
      email_reason: 'push_not_accepted',
      dedupe_key: expect.stringContaining(assignment.id),
    })
    expect(n?.done_at).not.toBeNull()
    // Nichts mehr fällig
    expect(await deliverDue()).toBe(0)
  })

  it('stellt eine erledigte Benachrichtigung auch nach Ablauf der Sperrfrist nicht noch einmal zu', async () => {
    await setup()
    await scheduleShiftReminders(ctx.db, 120)
    expect(await deliverDue()).toBe(1)
    await makeDue()
    expect(await deliverDue()).toBe(0)
    expect(ctx.mailer.sent).toHaveLength(1)
  })

  it('erinnert nicht bei Eintragung innerhalb des Zeitfensters, Absage, offener Freigabe oder später Schicht', async () => {
    await setup({ assignedHoursAgo: 0.25 })
    expect(await scheduleShiftReminders(ctx.db, 120)).toBe(0)

    await setup({ status: 'cancelled' })
    expect(await scheduleShiftReminders(ctx.db, 120)).toBe(0)

    await setup({ status: 'pending_approval' })
    expect(await scheduleShiftReminders(ctx.db, 120)).toBe(0)

    await setup({ startsInHours: 3 })
    expect(await scheduleShiftReminders(ctx.db, 120)).toBe(0)

    expect(await scheduleShiftReminders(ctx.db, 0)).toBe(0)
  })

  it('erinnert nicht, wenn die Person gerade erst freigegeben oder schon eingecheckt ist', async () => {
    const { assignment } = await setup()
    const change = (values: { decided_at?: string; checked_in_at?: string }) =>
      ctx.db.updateTable('shift_assignment').set(values).where('id', '=', assignment.id).execute()
    // Die Freigabe hat eine eigene Benachrichtigung.
    await change({ decided_at: hoursFromNow(-0.25) })
    expect(await scheduleShiftReminders(ctx.db, 120)).toBe(0)
    await change({ decided_at: hoursFromNow(-3), checked_in_at: hoursFromNow(-0.1) })
    expect(await scheduleShiftReminders(ctx.db, 120)).toBe(0)
  })

  it('verwirft die Erinnerung, wenn die Person inzwischen eingecheckt ist', async () => {
    const { assignment } = await setup()
    await scheduleShiftReminders(ctx.db, 120)
    await ctx.db
      .updateTable('shift_assignment')
      .set({ checked_in_at: hoursFromNow(0) })
      .where('id', '=', assignment.id)
      .execute()
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(0)
    expect(await notifications()).toMatchObject([{ last_error: 'checked_in' }])
  })

  it('erinnert nicht an Schichten eines inaktiven Festivaljahres', async () => {
    const { festival } = await setup()
    await ctx.db.updateTable('festival').set({ is_active: false }).where('id', '=', festival.id).execute()
    expect(await scheduleShiftReminders(ctx.db, 120)).toBe(0)
  })

  it('verwirft die Erinnerung, wenn die Person inzwischen ausgetragen ist', async () => {
    const { assignment } = await setup()
    await scheduleShiftReminders(ctx.db, 120)
    await ctx.db.updateTable('shift_assignment').set({ status: 'cancelled' }).where('id', '=', assignment.id).execute()
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(0)
    expect(push.calls).toHaveLength(0)
    const [n] = await notifications()
    expect(n).toMatchObject({ email_result: 'skipped', last_error: 'assignment_inactive' })
  })

  it('plant nach einer Verschiebung eine neue Erinnerung für die neue Zeit', async () => {
    const { shift } = await setup()
    await scheduleShiftReminders(ctx.db, 120)
    await ctx.db
      .updateTable('shift')
      .set({ starts_at: hoursFromNow(1), ends_at: hoursFromNow(3) })
      .where('id', '=', shift.id)
      .execute()
    expect(await scheduleShiftReminders(ctx.db, 120)).toBe(1)
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(1)
    const rows = await notifications()
    expect(rows.map((r) => r.last_error).sort()).toEqual([null, 'shift_moved'].sort())
  })
})

describe('Push zuerst, E-Mail als Ersatz (LH-F-52)', () => {
  it('schickt Push mit Bestätigungs-Token, TTL, Dringlichkeit und Topic', async () => {
    const { user, assignment } = await setup()
    const device = await addDevice(ctx.db, user.id)
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    expect(push.calls).toHaveLength(1)
    const call = push.calls[0]
    expect(call?.target.endpoint).toBe(device.endpoint)
    expect(call?.request.urgency).toBe('high')
    expect(call?.request.topic).toBe(pushTopic(`reminder:${assignment.id}`))
    // Bis Schichtbeginn in 1,5 Stunden
    expect(call?.request.ttl).toBeGreaterThan(5300)
    expect(call?.request.ttl).toBeLessThanOrEqual(5400)
    const payload = JSON.parse(call?.request.payload ?? '{}')
    expect(payload).toMatchObject({
      notification: {
        title: expect.stringContaining('Hauptbar'),
        navigate: 'http://localhost:5173/helfer',
        lang: 'de-DE',
        data: { ack: expect.any(String), url: '/helfer' },
      },
    })
    const delivery = await ctx.db.selectFrom('push_delivery').selectAll().executeTakeFirstOrThrow()
    expect(delivery).toMatchObject({ id: ackIdOf(call), status: 'accepted', http_status: 201 })
  })

  it('schickt das Declarative-Format nur an Apples Push-Dienst, allen anderen eine gewöhnliche Push-Nachricht', async () => {
    const { user } = await setup()
    const endpoints = {
      apple: 'https://web.push.apple.com/QGx9',
      chrome: 'https://fcm.googleapis.com/fcm/send/abc',
      firefox: 'https://updates.push.services.mozilla.com/wpush/v2/abc',
    }
    for (const endpoint of Object.values(endpoints)) await addDevice(ctx.db, user.id, { endpoint })
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    const payloadFor = (endpoint: string) =>
      JSON.parse(push.calls.find((c) => c.target.endpoint === endpoint)?.request.payload ?? '{}')

    const apple = payloadFor(endpoints.apple)
    expect(apple).toMatchObject({ web_push: 8030, mutable: true, notification: { mutable: true } })
    for (const endpoint of [endpoints.chrome, endpoints.firefox]) {
      const other = payloadFor(endpoint)
      expect(other).not.toHaveProperty('web_push')
      expect(other).not.toHaveProperty('mutable')
      expect(other.notification).not.toHaveProperty('mutable')
      // Bis auf diese Felder und das Bestätigungs-Token je Gerät ist die Nachricht dieselbe.
      const { mutable: _mutable, data: appleData, ...appleRest } = apple.notification
      const { data: otherData, ...otherRest } = other.notification
      expect(otherRest).toEqual(appleRest)
      expect(otherData.url).toBe(appleData.url)
      expect(otherData.ack).not.toBe(appleData.ack)
    }
  })

  it('wartet nach angenommenem Push auf die Bestätigung und schickt dann keine E-Mail', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id)
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    let [n] = await notifications()
    expect(n).toMatchObject({ push_result: 'sent', email_result: null, email_reason: null, done_at: null, attempts: 0 })
    const deadline = new Date(n?.ack_deadline_at ?? 0).getTime()
    expect(deadline).toBeGreaterThan(Date.now() + 9 * 60_000)
    expect(deadline).toBeLessThanOrEqual(Date.now() + 10 * 60_000)
    expect(new Date(n?.next_attempt_at ?? 0).getTime()).toBe(deadline)
    expect(await deliverDue()).toBe(0)

    const res = await ctx.app.inject({ method: 'POST', url: '/api/push/ack', payload: { id: ackIdOf(push.calls[0]) } })
    expect(res.statusCode).toBe(204)
    ;[n] = await notifications()
    expect(n).toMatchObject({ push_result: 'sent', email_result: 'not_needed' })
    expect(n?.push_acked_at).not.toBeNull()
    expect(n?.done_at).not.toBeNull()
    await passAckDeadline()
    expect(await markMissedDeliveries(ctx.db)).toBe(0)
    expect(await deliverDue()).toBe(0)
    expect(ctx.mailer.sent).toHaveLength(0)
  })

  it('schickt nach Ablauf der Frist ohne Bestätigung eine E-Mail und zählt das Gerät als verpasst', async () => {
    const { user } = await setup()
    const device = await addDevice(ctx.db, user.id)
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(0)
    await passAckDeadline()
    expect(await markMissedDeliveries(ctx.db)).toBe(1)
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(1)
    const [n] = await notifications()
    expect(n).toMatchObject({ push_result: 'sent', email_result: 'sent', email_reason: 'no_ack', attempts: 1 })
    const sub = await ctx.db.selectFrom('push_subscription').selectAll().where('id', '=', device.id).executeTakeFirst()
    expect(sub?.consecutive_unacked).toBe(1)
    const delivery = await ctx.db.selectFrom('push_delivery').selectAll().executeTakeFirstOrThrow()
    expect(delivery.status).toBe('missed')

    // Eine späte Bestätigung zählt für das Gerät, ändert aber nichts an der verschickten E-Mail.
    expect(await acknowledgeDelivery(ctx.db, delivery.id)).toBe(true)
    const after = await ctx.db
      .selectFrom('push_subscription')
      .selectAll()
      .where('id', '=', device.id)
      .executeTakeFirst()
    expect(after?.consecutive_unacked).toBe(0)
    expect((await notifications())[0]).toMatchObject({ email_result: 'sent' })
  })

  it('erledigt die Benachrichtigung, wenn die Bestätigung schneller da ist als die Antwort des Push-Dienstes', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id)
    push.respond(async (_target, request) => {
      const { notification } = JSON.parse(request.payload)
      await acknowledgeDelivery(ctx.db, notification.data.ack)
      return ACCEPTED
    })
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    const [n] = await notifications()
    expect(n).toMatchObject({ push_result: 'sent', email_result: 'not_needed' })
    expect(n?.done_at).not.toBeNull()
    const delivery = await ctx.db.selectFrom('push_delivery').selectAll().executeTakeFirstOrThrow()
    expect(delivery.status).toBe('acked')
  })

  it('schickt keine E-Mail, wenn die Bestätigung eintrifft, nachdem die Zeile nach Ablauf der Frist übernommen wurde', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id)
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    await passAckDeadline()
    // Die Bestätigung kommt direkt nach der Übernahme: Die Kopie der Zeile kennt sie noch nicht.
    const db = dbWithEventAfterFirstQuery(() => acknowledgeDelivery(ctx.db, ackIdOf(push.calls[0])))
    expect(await processDueNotifications({ ...notifyDeps(ctx.app), db })).toBe(1)
    expect(ctx.mailer.sent).toHaveLength(0)
    const [n] = await notifications()
    expect(n).toMatchObject({ push_result: 'sent', email_result: 'not_needed', email_reason: null, last_error: null })
    expect(n?.push_acked_at).not.toBeNull()
    expect(await deliverDue()).toBe(0)
  })

  it('schickt keine E-Mail mehr, wenn die Bestätigung zwischen zwei Mailversuchen eintrifft', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id)
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    await passAckDeadline()
    ctx.mailer.failNext(mailServerDown())
    await deliverDue()
    expect((await notifications())[0]).toMatchObject({ email_reason: 'no_ack', email_result: null, done_at: null })

    const res = await ctx.app.inject({ method: 'POST', url: '/api/push/ack', payload: { id: ackIdOf(push.calls[0]) } })
    expect(res.statusCode).toBe(204)
    await makeDue()
    expect(await deliverDue()).toBe(1)
    expect(ctx.mailer.sent).toHaveLength(0)
    const [n] = await notifications()
    expect(n).toMatchObject({ push_result: 'sent', email_result: 'not_needed', last_error: null })
    expect(n?.done_at).not.toBeNull()
  })

  it('schickt keine E-Mail, wenn das Gerät bestätigt, der Versand an den Push-Dienst aber in eine Zeitüberschreitung läuft', async () => {
    const { user } = await setup()
    const device = await addDevice(ctx.db, user.id)
    push.respond(async (_target, request) => {
      await acknowledgeDelivery(ctx.db, ackIdOf({ request }))
      return { kind: 'transient', status: null, reason: 'timeout' }
    })
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(0)
    // Zugestellt, obwohl die Antwort des Push-Dienstes ausblieb: Das Profil meldet sonst eine E-Mail, die es nicht gibt.
    expect((await notifications())[0]).toMatchObject({
      push_result: 'sent',
      email_result: 'not_needed',
      done_at: expect.any(String),
    })
    // Die Bestätigung bleibt stehen, auch in der Datenauskunft.
    const delivery = await ctx.db.selectFrom('push_delivery').selectAll().executeTakeFirstOrThrow()
    expect(delivery).toMatchObject({ subscription_id: device.id, status: 'acked', acked_at: expect.any(String) })
  })

  it('schickt die gewählte E-Mail auch dann nach, wenn das Gerät vor dem zweiten Mailversuch bestätigt', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id)
    await ctx.db.updateTable('app_user').set({ notify_email: 'always' }).where('id', '=', user.id).execute()
    await scheduleShiftReminders(ctx.db, 120)
    ctx.mailer.failNext(mailServerDown())
    await deliverDue()
    await acknowledgeDelivery(ctx.db, ackIdOf(push.calls[0]))
    expect((await notifications())[0]).toMatchObject({ email_reason: 'always', done_at: null })
    await makeDue()
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(1)
    expect((await notifications())[0]).toMatchObject({ email_result: 'sent' })
  })

  it('schickt bei einer Notfall-Einteilung die E-Mail auch dann nach, wenn das Gerät vorher bestätigt', async () => {
    const { user, assignment } = await setup()
    await addDevice(ctx.db, user.id)
    const snapshot = await loadShiftSnapshot(ctx.db, assignment.id)
    if (!snapshot) throw new Error('Einteilung fehlt')
    const { status: _status, userId: _userId, ...data } = snapshot
    await enqueueNotification(ctx.db, {
      userId: user.id,
      kind: 'assignment_added',
      data: { ...data, source: 'emergency' },
      expiresAt: data.endsAt,
    })
    ctx.mailer.failNext(mailServerDown())
    await deliverDue()
    await acknowledgeDelivery(ctx.db, ackIdOf(push.calls[0]))
    expect((await notifications())[0]).toMatchObject({ email_reason: 'urgent', done_at: null })
    await makeDue()
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(1)
    expect((await notifications())[0]).toMatchObject({ email_result: 'sent', email_reason: 'urgent' })
  })

  /**
   * Stellt zu, während das Speichern des Push-Ergebnisses einmal scheitert: `before` nichts gespeichert, `after`
   * gespeichert, aber die Antwort ging verloren. Alles Weitere läuft wieder.
   */
  async function deliverWithBrokenPushResult(moment: 'before' | 'after') {
    const affected = new Set<unknown>()
    let failed = false
    const breakConnection = () => {
      failed = true
      throw new Error('Connection terminated unexpectedly')
    }
    const db = ctx.db.withPlugin({
      transformQuery: ({ node, queryId }) => {
        if (!failed && JSON.stringify(node).includes('"ack_deadline_at"')) {
          if (moment === 'before') breakConnection()
          affected.add(queryId)
        }
        return node
      },
      transformResult: async ({ queryId, result }) => {
        if (affected.has(queryId) && !failed) breakConnection()
        return result
      },
    })
    await processDueNotifications({ ...notifyDeps(ctx.app), db, log: () => {} })
    expect(failed).toBe(true)
  }

  it('hält die Frist ein, wenn beim Speichern des Push-Ergebnisses nur die Antwort der Datenbank verloren geht', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id)
    await scheduleShiftReminders(ctx.db, 120)
    await deliverWithBrokenPushResult('after')
    const [n] = await notifications()
    expect(n).toMatchObject({ push_result: 'sent', email_reason: null, done_at: null })
    expect(minutesUntil(n?.next_attempt_at)).toBeCloseTo(10, 0)
  })

  it('wiederholt die E-Mail nach einer Minute, wenn nur die Antwort der Datenbank verloren geht', async () => {
    // Ohne Gerät mit Push wartet die Zeile auf keine Bestätigung, also auch nicht auf das Ende der Sperrfrist.
    await setup()
    await scheduleShiftReminders(ctx.db, 120)
    await deliverWithBrokenPushResult('after')
    const [n] = await notifications()
    expect(n).toMatchObject({ push_result: 'no_subscription', email_reason: 'push_not_accepted', done_at: null })
    expect(minutesUntil(n?.next_attempt_at)).toBeCloseTo(1, 0)
  })

  it('schickt einen schon bestätigten Push nicht noch einmal, wenn sein Ergebnis nicht gespeichert wurde', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id)
    push.respond(async (_target, request) => {
      await acknowledgeDelivery(ctx.db, ackIdOf({ request }))
      return ACCEPTED
    })
    await scheduleShiftReminders(ctx.db, 120)
    await deliverWithBrokenPushResult('before')
    expect((await notifications())[0]).toMatchObject({ push_result: null, done_at: null })
    await makeDue()
    await deliverDue()
    expect(push.calls).toHaveLength(1)
    expect(ctx.mailer.sent).toHaveLength(0)
    expect((await notifications())[0]).toMatchObject({ push_result: 'sent', email_result: 'not_needed' })
  })

  it('wartet nicht erneut, wenn die Uhr des Servers hinter der Uhr der Datenbank liegt', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id)
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    await passAckDeadline()
    // Für die Datenbank ist die Frist seit 36 Sekunden vorbei, für den Server erst in 24 Sekunden.
    const realNow = Date.now
    vi.spyOn(Date, 'now').mockImplementation(() => realNow() - 60_000)
    expect(await processDueNotifications(notifyDeps(ctx.app), { maxMs: 2_000 })).toBe(1)
    expect(ctx.mailer.sent).toHaveLength(1)
    expect((await notifications())[0]).toMatchObject({ attempts: 1, email_result: 'sent', email_reason: 'no_ack' })
  })

  it('lässt eine durch die Bestätigung erledigte Benachrichtigung erledigt, auch wenn sie danach als abgelaufen gilt', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id)
    await enqueueNotification(ctx.db, { userId: user.id, kind: 'test', expiresAt: hoursFromNow(1) })
    await deliverDue()
    expect((await notifications())[0]).toMatchObject({ push_result: 'sent', done_at: null })
    await ctx.db
      .updateTable('notification')
      .set({ expires_at: hoursFromNow(-0.01), next_attempt_at: hoursFromNow(-0.01) })
      .execute()
    const db = dbWithEventAfterFirstQuery(() => acknowledgeDelivery(ctx.db, ackIdOf(push.calls[0])))
    await processDueNotifications({ ...notifyDeps(ctx.app), db })
    const [n] = await notifications()
    expect(n).toMatchObject({ push_result: 'sent', email_result: 'not_needed', last_error: null })
    expect(ctx.mailer.sent).toHaveLength(0)
  })

  it('schickt Push und E-Mail sofort zusammen, wenn bis zum Schichtbeginn die Zeit zum Warten nicht reicht', async () => {
    // 9 Minuten bis zum Beginn, die Frist für die Bestätigung beträgt 10 Minuten.
    const { user } = await setup({ startsInHours: 0.15 })
    await addDevice(ctx.db, user.id)
    expect(await scheduleShiftReminders(ctx.db, 120)).toBe(1)
    await deliverDue()
    expect(push.calls).toHaveLength(1)
    expect(ctx.mailer.sent).toHaveLength(1)
    expect(ctx.mailer.sent[0]?.text).toContain('weil bis zum Schichtbeginn zu wenig Zeit bleibt')
    const [n] = await notifications()
    expect(n).toMatchObject({ push_result: 'sent', email_result: 'sent', email_reason: 'short_notice' })
    // Als verpasst zählt das Gerät spätestens zum Schichtbeginn.
    expect(new Date(n?.ack_deadline_at ?? 0).getTime()).toBeLessThanOrEqual(new Date(n?.expires_at ?? 0).getTime())
  })

  it('schickt Push und E-Mail sofort zusammen, wenn nach der Frist zu wenig Zeit für die Ersatz-E-Mail bliebe', async () => {
    // 11 Minuten bis zum Beginn: mehr als die Frist von 10 Minuten, aber nicht genug für die E-Mail danach.
    const { user } = await setup({ startsInHours: 11 / 60 })
    await addDevice(ctx.db, user.id)
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    expect(push.calls).toHaveLength(1)
    expect(ctx.mailer.sent).toHaveLength(1)
    expect((await notifications())[0]).toMatchObject({ email_result: 'sent', email_reason: 'short_notice' })
  })

  it('schickt die E-Mail auch dann sofort, wenn die Schicht in weniger als einer Minute beginnt', async () => {
    const { user } = await setup({ startsInHours: 0.01 })
    await addDevice(ctx.db, user.id)
    expect(await scheduleShiftReminders(ctx.db, 120)).toBe(1)
    await deliverDue()
    expect(push.calls).toHaveLength(1)
    expect(ctx.mailer.sent).toHaveLength(1)
    expect((await notifications())[0]).toMatchObject({ email_result: 'sent', email_reason: 'short_notice' })
  })

  it('wartet auf die Bestätigung, wenn bis zum Schichtbeginn Zeit für Frist und Ersatz-E-Mail bleibt', async () => {
    // 13 Minuten bis zum Beginn: mehr als 10 Minuten Frist und 2 Minuten für die E-Mail.
    const { user } = await setup({ startsInHours: 13 / 60 })
    await addDevice(ctx.db, user.id)
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(0)
    expect((await notifications())[0]).toMatchObject({ push_result: 'sent', email_reason: null, done_at: null })
  })

  it('schickt sofort auch eine E-Mail, wenn die Geräte zuletzt mehrfach nicht bestätigt haben', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id, { consecutive_unacked: UNRELIABLE_AFTER })
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    expect(push.calls).toHaveLength(1)
    expect(ctx.mailer.sent).toHaveLength(1)
    const [n] = await notifications()
    expect(n).toMatchObject({ push_result: 'sent', email_result: 'sent', email_reason: 'push_unreliable' })
  })

  it('zählt verpasste Zustellungen, ohne sich mit einer Abmeldung im selben Moment zu sperren', async () => {
    const { user } = await setup()
    const { user: other } = await setup()
    const device = await addDevice(ctx.db, user.id)
    await addDevice(ctx.db, other.id)
    await enqueueNotification(ctx.db, { userId: user.id, kind: 'test' })
    await enqueueNotification(ctx.db, { userId: other.id, kind: 'test' })
    await deliverDue()
    await passAckDeadline()
    let counting: Promise<number> | undefined
    let logout: Promise<{ statusCode: number }> | undefined
    // Das Zählen hält bei der zweiten Person kurz an. In diesem Moment meldet sich die erste ab.
    await ctx.db.transaction().execute(async (trx) => {
      await trx
        .selectFrom('push_delivery')
        .select('push_delivery.id')
        .innerJoin('notification', 'notification.id', 'push_delivery.notification_id')
        .where('notification.user_id', '=', other.id)
        .forUpdate()
        .execute()
      counting = markMissedDeliveries(ctx.db)
      await waitForLocks(ctx.db, 1)
      const payload = { pushEndpoint: device.endpoint }
      logout = ctx.app
        .inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie: user.cookie }, payload })
        .then((res) => res)
      await waitForLocks(ctx.db, 2)
    })
    expect((await logout)?.statusCode).toBe(204)
    expect(await counting).toBe(2)
    const left = await ctx.db.selectFrom('push_subscription').select(['user_id', 'consecutive_unacked']).execute()
    expect(left).toEqual([{ user_id: other.id, consecutive_unacked: 1 }])
  })

  it('zählt Zustellungen an ein gerade geändertes Abo erst beim nächsten Durchgang', async () => {
    const { user } = await setup()
    const device = await addDevice(ctx.db, user.id)
    await enqueueNotification(ctx.db, { userId: user.id, kind: 'test' })
    await deliverDue()
    await passAckDeadline()
    let first: Promise<number> | undefined
    await ctx.db.transaction().execute(async (trx) => {
      await trx.selectFrom('push_subscription').select('id').where('id', '=', device.id).forUpdate().execute()
      first = markMissedDeliveries(ctx.db)
      // Wartete es auf die Sperre, käme es hier nie zurück.
      await Promise.race([first, new Promise((resolve) => setTimeout(resolve, 1000))])
    })
    expect(await first).toBe(0)
    expect(await markMissedDeliveries(ctx.db)).toBe(1)
  })

  it('stellt nach zwei unbestätigten Nachrichten hintereinander auf sofortige E-Mail um', async () => {
    const { user } = await setup({ startsInHours: 24 })
    const device = await addDevice(ctx.db, user.id)
    const send = async () => {
      await enqueueNotification(ctx.db, { userId: user.id, kind: 'test' })
      await deliverDue()
    }
    for (let missed = 1; missed <= UNRELIABLE_AFTER; missed++) {
      await send()
      // Vor Ablauf der Frist gilt nichts als verpasst.
      expect(await markMissedDeliveries(ctx.db)).toBe(0)
      await passAckDeadline()
      expect(await markMissedDeliveries(ctx.db)).toBe(1)
      const sub = await ctx.db
        .selectFrom('push_subscription')
        .select('consecutive_unacked')
        .where('id', '=', device.id)
        .executeTakeFirst()
      expect(sub?.consecutive_unacked).toBe(missed)
      await deliverDue()
      expect((await notifications()).at(-1)).toMatchObject({ email_reason: 'no_ack' })
    }
    ctx.mailer.sent.length = 0
    await send()
    expect(ctx.mailer.sent).toHaveLength(1)
    expect((await notifications()).at(-1)).toMatchObject({ push_result: 'sent', email_reason: 'push_unreliable' })
  })

  it('wartet auf die Bestätigung, solange eines von zwei Geräten zuverlässig bestätigt', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id, { consecutive_unacked: UNRELIABLE_AFTER })
    await addDevice(ctx.db, user.id)
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    expect(push.calls).toHaveLength(2)
    expect(ctx.mailer.sent).toHaveLength(0)
    expect((await notifications())[0]).toMatchObject({ push_result: 'sent', email_reason: null, done_at: null })
  })

  it('schickt sofort auch eine E-Mail, wenn der Push-Dienst die Aufbewahrungsfrist kürzt', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id)
    push.respond({ kind: 'accepted', status: 201, ttl: 60 })
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(1)
    expect((await notifications())[0]).toMatchObject({ email_reason: 'push_unreliable' })
  })

  it('schickt zusätzlich eine E-Mail, wenn die Person das im Profil gewählt hat', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id)
    const res = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/me',
      headers: { cookie: user.cookie },
      payload: { notifyEmail: 'always' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().user.notifyEmail).toBe('always')
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    expect(push.calls).toHaveLength(1)
    expect(ctx.mailer.sent).toHaveLength(1)
    expect(ctx.mailer.sent[0]?.text).toContain('immer auch per E-Mail')
    const [n] = await notifications()
    expect(n).toMatchObject({ push_result: 'sent', email_result: 'sent', email_reason: 'always' })
  })

  it('schickt eine E-Mail, wenn Push scheitert oder einen Fehler wirft', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id)
    push.respond({ kind: 'transient', status: 503, reason: null })
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(1)
    expect((await notifications())[0]).toMatchObject({ push_result: 'failed', email_reason: 'push_not_accepted' })

    await ctx.db.deleteFrom('notification').execute()
    ctx.mailer.sent.length = 0
    push.respond(new Error('Push-Dienst nicht erreichbar'))
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(1)
    const [n] = await notifications()
    expect(n).toMatchObject({ push_result: 'failed', email_result: 'sent' })
  })

  it('wertet den Push als angenommen, wenn ein Abo während des Versands gelöscht wird und ein anderes Gerät annimmt', async () => {
    const { user } = await setup()
    const gone = await addDevice(ctx.db, user.id)
    const phone = await addDevice(ctx.db, user.id)
    await scheduleShiftReminders(ctx.db, 120)
    // Das Abo verschwindet, nachdem die Abos gelesen wurden (z. B. Abmelden auf diesem Gerät).
    const db = dbWithEventAfterFirstQuery(() =>
      ctx.db.deleteFrom('push_subscription').where('id', '=', gone.id).execute(),
    )
    const deps = notifyDeps(ctx.app)
    await processDueNotifications({ ...deps, push: { ...deps.push, db } })
    expect(push.calls.map((c) => c.target.endpoint)).toEqual([phone.endpoint])
    expect(ctx.mailer.sent).toHaveLength(0)
    const [n] = await notifications()
    expect(n).toMatchObject({ push_result: 'sent', email_reason: null, done_at: null })
    expect(n?.ack_deadline_at).not.toBeNull()

    // Die Bestätigung des anderen Geräts erledigt die Benachrichtigung ohne E-Mail.
    await acknowledgeDelivery(ctx.db, ackIdOf(push.calls[0]))
    expect((await notifications())[0]).toMatchObject({ email_result: 'not_needed' })
  })

  it('schickt eine E-Mail, wenn das einzige Abo während des Versands gelöscht wird', async () => {
    const { user } = await setup()
    const gone = await addDevice(ctx.db, user.id)
    await scheduleShiftReminders(ctx.db, 120)
    const db = dbWithEventAfterFirstQuery(() =>
      ctx.db.deleteFrom('push_subscription').where('id', '=', gone.id).execute(),
    )
    const deps = notifyDeps(ctx.app)
    await processDueNotifications({ ...deps, push: { ...deps.push, db } })
    expect(push.calls).toHaveLength(0)
    expect(ctx.mailer.sent).toHaveLength(1)
    expect((await notifications())[0]).toMatchObject({ push_result: 'failed', email_reason: 'push_not_accepted' })
  })

  it('löscht abgemeldete Abos (404/410) und schickt eine E-Mail', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id)
    push.respond({ kind: 'gone', status: 410, reason: 'Unregistered' })
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    expect(await ctx.db.selectFrom('push_subscription').selectAll().execute()).toHaveLength(0)
    expect(ctx.mailer.sent).toHaveLength(1)
    expect((await notifications())[0]).toMatchObject({ push_result: 'no_subscription', email_result: 'sent' })
  })

  it('behält abgelehnte Abos (401/403), solange Push bei keinem anderen Gerät funktioniert', async () => {
    const { user } = await setup()
    const device = await addDevice(ctx.db, user.id)
    push.respond({ kind: 'rejected', status: 401, reason: 'errno 109' })
    for (let i = 0; i < 6; i++) {
      await ctx.db.deleteFrom('notification').execute()
      await scheduleShiftReminders(ctx.db, 120)
      await deliverDue()
    }
    const sub = await ctx.db.selectFrom('push_subscription').selectAll().where('id', '=', device.id).executeTakeFirst()
    expect(sub).toMatchObject({ failure_count: 6, last_error: '401 errno 109' })
    expect(ctx.mailer.sent).toHaveLength(6)
  })

  it('löscht ein mehrfach abgelehntes Abo, wenn ein anderes Gerät desselben Dienstes währenddessen angenommen wird', async () => {
    const { user } = await setup()
    const broken = await addDevice(ctx.db, user.id)
    const other = await registerUser(ctx.app)
    const working = await addDevice(ctx.db, other.id)
    push.respond((target) =>
      target.endpoint === broken.endpoint ? { kind: 'rejected', status: 403, reason: 'VapidPkHashMismatch' } : ACCEPTED,
    )
    const round = async () => {
      await ctx.db.deleteFrom('notification').execute()
      await scheduleShiftReminders(ctx.db, 120)
      await enqueueNotification(ctx.db, { userId: other.id, kind: 'test' })
      await deliverDue()
    }
    for (let i = 0; i < DELETE_AFTER_REJECTIONS - 1; i++) await round()
    // Noch eine Ablehnung zu wenig: Das Abo bleibt.
    const before = await ctx.db
      .selectFrom('push_subscription')
      .selectAll()
      .where('id', '=', broken.id)
      .executeTakeFirst()
    expect(before).toMatchObject({ failure_count: DELETE_AFTER_REJECTIONS - 1 })
    expect(before?.first_rejected_at).not.toBeNull()

    await round()
    const left = await ctx.db.selectFrom('push_subscription').select(['id', 'failure_count']).execute()
    expect(left).toEqual([{ id: working.id, failure_count: 0 }])
    // Beide Geräte wurden in jedem Lauf wirklich angesprochen.
    expect(push.calls.filter((c) => c.target.endpoint === working.endpoint)).toHaveLength(DELETE_AFTER_REJECTIONS)
    expect(push.calls.filter((c) => c.target.endpoint === broken.endpoint)).toHaveLength(DELETE_AFTER_REJECTIONS)
    // Der Browser gibt das Abo weiter aus. Trüge die App es wieder ein, begänne alles von vorn.
    const keys = { p256dh: broken.p256dh, auth: broken.auth, installationId: crypto.randomUUID() }
    await expect(saveSubscription(ctx.db, user.id, { endpoint: broken.endpoint, ...keys })).rejects.toThrow(
      'push_endpoint_gone',
    )
  })

  it('behält abgelehnte Abos, wenn der Dienst alle Geräte ablehnt, auch nach einem Erfolg von vor der Störung', async () => {
    const { user } = await setup()
    const mine = await addDevice(ctx.db, user.id, { last_success_at: hoursFromNow(-1) })
    const other = await registerUser(ctx.app)
    const theirs = await addDevice(ctx.db, other.id, { last_success_at: hoursFromNow(-1) })
    // Zum Beispiel ein falscher VAPID-Schlüssel nach einem Neustart: Der Dienst lehnt jede Nachricht ab.
    push.respond({ kind: 'rejected', status: 403, reason: 'BadJwtToken' })
    for (let i = 0; i < DELETE_AFTER_REJECTIONS + 1; i++) {
      await ctx.db.deleteFrom('notification').execute()
      await scheduleShiftReminders(ctx.db, 120)
      await enqueueNotification(ctx.db, { userId: other.id, kind: 'test' })
      await deliverDue()
    }
    const rows = await ctx.db.selectFrom('push_subscription').select(['id', 'failure_count']).orderBy('id').execute()
    const expected = [mine.id, theirs.id].sort().map((id) => ({ id, failure_count: DELETE_AFTER_REJECTIONS + 1 }))
    expect(rows).toEqual(expected)
  })

  it('behält ein abgelehntes Abo, wenn Push nur bei einem anderen Dienst funktioniert', async () => {
    const { user } = await setup()
    const broken = await addDevice(ctx.db, user.id)
    const apple = await addDevice(ctx.db, user.id, { endpoint: 'https://web.push.apple.com/QGx9' })
    push.respond((target) =>
      target.endpoint === broken.endpoint ? { kind: 'rejected', status: 401, reason: 'errno 109' } : ACCEPTED,
    )
    for (let i = 0; i < DELETE_AFTER_REJECTIONS + 1; i++) {
      await ctx.db.deleteFrom('notification').execute()
      await scheduleShiftReminders(ctx.db, 120)
      await deliverDue()
    }
    const ids = (await ctx.db.selectFrom('push_subscription').select('id').execute()).map((r) => r.id)
    expect(ids.sort()).toEqual([broken.id, apple.id].sort())
  })

  it('zählt vorübergehende Fehler nicht als Ablehnung und beginnt nach einem Erfolg neu zu zählen', async () => {
    const { user } = await setup()
    const flaky = await addDevice(ctx.db, user.id)
    const other = await registerUser(ctx.app)
    const working = await addDevice(ctx.db, other.id)
    const state = () =>
      ctx.db
        .selectFrom('push_subscription')
        .select(['failure_count', 'first_rejected_at', 'last_error'])
        .where('id', '=', flaky.id)
        .executeTakeFirst()
    const round = async (result: TransportResult) => {
      push.respond((target) => (target.endpoint === working.endpoint ? ACCEPTED : result))
      await ctx.db.deleteFrom('notification').execute()
      await scheduleShiftReminders(ctx.db, 120)
      await enqueueNotification(ctx.db, { userId: other.id, kind: 'test' })
      await deliverDue()
    }
    // 429, 5xx und Zeitüberschreitungen sagen nichts über das Abo aus.
    for (let i = 0; i < DELETE_AFTER_REJECTIONS; i++) await round({ kind: 'transient', status: 503, reason: null })
    expect(await state()).toEqual({ failure_count: 0, first_rejected_at: null, last_error: '503' })

    // Eine einzelne Ablehnung danach löscht das Abo nicht, obwohl ein anderes Gerät funktioniert.
    await round({ kind: 'rejected', status: 403, reason: 'BadJwtToken' })
    expect(await state()).toMatchObject({ failure_count: 1, last_error: '403 BadJwtToken' })
    expect((await state())?.first_rejected_at).not.toBeNull()

    await round(ACCEPTED)
    expect(await state()).toEqual({ failure_count: 0, first_rejected_at: null, last_error: null })
  })

  it('wartet bei mehreren Geräten auf eine Bestätigung von irgendeinem', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id)
    await addDevice(ctx.db, user.id)
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    expect(push.calls).toHaveLength(2)
    await acknowledgeDelivery(ctx.db, ackIdOf(push.calls[1]))
    await passAckDeadline()
    expect(await markMissedDeliveries(ctx.db)).toBe(1)
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(0)
    expect((await notifications())[0]).toMatchObject({ email_result: 'not_needed' })
    // Das Gerät ohne Bestätigung zählt trotzdem als verpasst.
    const subs = await ctx.db.selectFrom('push_subscription').select('consecutive_unacked').execute()
    expect(subs.map((r) => r.consecutive_unacked).sort()).toEqual([0, 1])
  })

  it('versucht es bei vorübergehenden Mailfehlern später erneut, ohne Push zu wiederholen', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id)
    await ctx.db.updateTable('app_user').set({ notify_email: 'always' }).where('id', '=', user.id).execute()
    await scheduleShiftReminders(ctx.db, 120)
    ctx.mailer.failNext(Object.assign(new Error('Greylisting'), { responseCode: 451, permanent: false }))
    await deliverDue()
    expect(push.calls).toHaveLength(1)
    expect(ctx.mailer.sent).toHaveLength(0)
    let [n] = await notifications()
    expect(n).toMatchObject({
      attempts: 1,
      push_result: 'sent',
      email_reason: 'always',
      email_result: null,
      last_error: 'Greylisting',
      done_at: null,
    })
    expect(new Date(n?.next_attempt_at ?? 0).getTime()).toBeGreaterThan(Date.now())
    // Noch nicht fällig
    expect(await deliverDue()).toBe(0)

    await ctx.db
      .updateTable('notification')
      .set({ next_attempt_at: hoursFromNow(-0.01) })
      .execute()
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(1)
    ;[n] = await notifications()
    expect(n).toMatchObject({ attempts: 2, push_result: 'sent', email_result: 'sent' })
    // Der zweite Versuch gilt nur der E-Mail: weiterhin eine Sendung und eine Zustellung.
    expect(push.calls).toHaveLength(1)
    expect(await ctx.db.selectFrom('push_delivery').select('id').execute()).toHaveLength(1)
  })

  it('gibt bei dauerhaften Mailfehlern sofort auf', async () => {
    await setup()
    await scheduleShiftReminders(ctx.db, 120)
    ctx.mailer.failNext(
      Object.assign(new Error('Mailbox unavailable'), { responseCode: 550, permanent: true, command: 'RCPT TO' }),
    )
    await deliverDue()
    const [n] = await notifications()
    expect(n).toMatchObject({ email_result: 'failed', last_error: 'Mailbox unavailable' })
    expect(n?.done_at).not.toBeNull()
  })

  it('holt die E-Mails nach, wenn der Mailserver die Anmeldung zeitweise ablehnt', async () => {
    await setup()
    await setup()
    await scheduleShiftReminders(ctx.db, 120)
    const badLogin = () =>
      Object.assign(new Error('Invalid login: 535 5.7.8 authentication failed'), {
        code: 'EAUTH',
        responseCode: 535,
        permanent: true,
        command: 'AUTH PLAIN',
      })
    ctx.mailer.failNext(badLogin(), badLogin())
    expect(await deliverDue()).toBe(2)
    expect((await notifications()).map((n) => n.done_at)).toEqual([null, null])
    // Der Betreiber hat die Zugangsdaten korrigiert.
    await makeDue()
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(2)
    expect((await notifications()).map((n) => n.email_result)).toEqual(['sent', 'sent'])
  })

  it('protokolliert nur den ersten vorübergehenden Mailfehler je Benachrichtigung, ohne E-Mail-Adresse', async () => {
    const { user } = await setup()
    await scheduleShiftReminders(ctx.db, 120)
    const [row] = await notifications()
    const greylisted = () =>
      Object.assign(new Error(`Recipient command failed: 451 4.7.1 <${user.email}>: Greylisted`), {
        responseCode: 451,
        permanent: false,
        command: 'RCPT TO',
        rejected: [user.email],
      })
    ctx.mailer.failNext(greylisted(), greylisted())
    expect(await deliverDueWithLog()).toEqual([
      `E-Mail für Benachrichtigung ${row?.id} beim 1. Versuch gescheitert, wird wiederholt: ` +
        'Recipient command failed: 451 4.7.1 <[Adresse]>: Greylisted',
    ])
    await makeDue()
    expect(await deliverDueWithLog()).toEqual([])
    expect((await notifications())[0]).toMatchObject({ attempts: 2, done_at: null })
  })

  it('nennt auch bei einem endgültigen Mailfehler keine E-Mail-Adresse im Protokoll', async () => {
    const { user } = await setup()
    await scheduleShiftReminders(ctx.db, 120)
    const unknownUser = Object.assign(new Error(`Recipient command failed: 550 5.1.1 <${user.email}>: User unknown`), {
      responseCode: 550,
      permanent: true,
      command: 'RCPT TO',
      rejected: [user.email],
    })
    ctx.mailer.failNext(unknownUser)
    const log = vi.fn()
    await processDueNotifications({ ...notifyDeps(ctx.app), log })
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0]).toEqual([expect.stringContaining('endgültig gescheitert: Recipient command failed: 550')])
    expect(JSON.stringify(log.mock.calls)).not.toContain(user.email)
  })

  it('wiederholt vorübergehend gescheiterte E-Mails nach 1, 5, 15, 30 und 60 Minuten, ohne Ablauf höchstens sechsmal', async () => {
    const { user } = await setup({ startsInHours: 24 })
    await enqueueNotification(ctx.db, { userId: user.id, kind: 'test' })
    const waits: number[] = []
    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt++) {
      ctx.mailer.failNext(mailServerDown())
      await deliverDue()
      const [n] = await notifications()
      expect(n).toMatchObject({ attempts: attempt, email_result: null, done_at: null })
      waits.push(Math.round(minutesUntil(n?.next_attempt_at)))
      await makeDue()
    }
    expect(waits).toEqual([1, 5, 15, 30, 60])
    ctx.mailer.failNext(mailServerDown())
    expect(await deliverDueWithLog()).toEqual([expect.stringContaining('endgültig gescheitert: connect ETIMEDOUT')])
    const [n] = await notifications()
    expect(n).toMatchObject({ attempts: MAX_ATTEMPTS, email_result: 'failed', last_error: 'connect ETIMEDOUT' })
    expect(n?.done_at).not.toBeNull()
  })

  it('verkürzt den Abstand kurz vor dem Ablauf auf ein Viertel der Restzeit, mindestens eine Minute', async () => {
    // Nach dem fünften Fehlschlag wären es sonst 60 Minuten.
    const { user } = await setup({ startsInHours: 24 })
    const waitWith = async (minutesLeft: number) => {
      await ctx.db.deleteFrom('notification').execute()
      await enqueueNotification(ctx.db, {
        userId: user.id,
        kind: 'test',
        expiresAt: new Date(Date.now() + minutesLeft * 60_000).toISOString(),
      })
      await ctx.db.updateTable('notification').set({ attempts: 4 }).execute()
      ctx.mailer.failNext(mailServerDown())
      await deliverDue()
      return minutesUntil((await notifications())[0]?.next_attempt_at)
    }
    expect(await waitWith(40)).toBeCloseTo(10, 1)
    expect(await waitWith(2)).toBeCloseTo(1, 1)
    expect(await waitWith(3 * 24 * 60)).toBeCloseTo(60, 1)
  })

  it('verkürzt den Abstand bei einer Notfall-Einteilung nach der Zeit bis zum Schichtbeginn', async () => {
    // Die Nachricht gilt bis zum Schichtende, nützt aber vor allem vor dem Beginn.
    const { user, assignment } = await setup({ startsInHours: 1 / 3 })
    const snapshot = await loadShiftSnapshot(ctx.db, assignment.id)
    if (!snapshot) throw new Error('Einteilung fehlt')
    const { status: _status, userId: _userId, ...data } = snapshot
    await enqueueNotification(ctx.db, {
      userId: user.id,
      kind: 'assignment_added',
      data: { ...data, source: 'emergency' },
      expiresAt: data.endsAt,
    })
    const fail = async (attempts: number) => {
      await ctx.db
        .updateTable('notification')
        .set({ attempts, next_attempt_at: hoursFromNow(-1) })
        .execute()
      ctx.mailer.failNext(mailServerDown())
      await deliverDue()
      return minutesUntil((await notifications())[0]?.next_attempt_at)
    }
    // 20 Minuten bis zum Beginn: Der vierte Versuch käme nach dem Plan erst 15 Minuten nach dem dritten.
    expect(await fail(2)).toBeCloseTo(5, 0)
    // Hat die Schicht begonnen, zählt wieder der Ablauf: Bis zum Schichtende sind es noch 110 Minuten.
    const started = { ...data, startsAt: hoursFromNow(-1 / 6), source: 'emergency' }
    await ctx.db
      .updateTable('notification')
      .set({ data: JSON.stringify(started), expires_at: hoursFromNow(11 / 6) })
      .execute()
    expect(await fail(4)).toBeCloseTo(27.5, 0)
  })

  it('gibt eine E-Mail nicht auf, solange die Benachrichtigung noch gilt', async () => {
    // Der Mailserver war über Nacht weg, die Schicht ist erst in drei Tagen.
    const { user } = await setup({ startsInHours: 72 })
    await enqueueNotification(ctx.db, { userId: user.id, kind: 'test', expiresAt: hoursFromNow(74) })
    await ctx.db
      .updateTable('notification')
      .set({ attempts: 3 * MAX_ATTEMPTS })
      .execute()
    ctx.mailer.failNext(mailServerDown())
    await deliverDue()
    expect((await notifications())[0]).toMatchObject({ email_result: null, done_at: null })
    await makeDue()
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(1)
  })

  it('schickt eine Mail, die vielleicht schon angekommen ist, höchstens sechsmal, auch wenn die Nachricht noch gilt', async () => {
    const { user } = await setup()
    await enqueueNotification(ctx.db, { userId: user.id, kind: 'test', expiresAt: hoursFromNow(24 * 14) })
    // Der Mailserver nimmt jede Mail ganz entgegen, antwortet aber zu spät.
    const unconfirmed = () => new UnconfirmedMailError(new Error('Timeout'))
    ctx.mailer.failNext(...Array.from({ length: MAX_ATTEMPTS }, unconfirmed))
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      expect((await notifications())[0]?.done_at).toBeNull()
      await makeDue()
      expect(await deliverDue()).toBe(1)
    }
    expect((await notifications())[0]).toMatchObject({ attempts: MAX_ATTEMPTS, email_result: 'failed' })
    expect((await notifications())[0]?.done_at).not.toBeNull()
  })

  it('gibt nach einem langen Ausfall nicht schon bei der ersten langsamen Antwort des Mailservers auf', async () => {
    const { user } = await setup()
    await enqueueNotification(ctx.db, { userId: user.id, kind: 'test', expiresAt: hoursFromNow(24 * 14) })
    await ctx.db
      .updateTable('notification')
      .set({ attempts: 3 * MAX_ATTEMPTS, last_error: 'Timeout', push_result: 'no_subscription' })
      .set({ email_reason: 'push_not_accepted' })
      .execute()
    ctx.mailer.failNext(new UnconfirmedMailError(new Error('Timeout')))
    await deliverDue()
    expect((await notifications())[0]).toMatchObject({ email_result: null, done_at: null })
    await makeDue()
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(1)
  })

  it('behält beim Ablauf den letzten Fehler und protokolliert ihn', async () => {
    const { user } = await setup()
    await scheduleShiftReminders(ctx.db, 120)
    ctx.mailer.failNext(
      Object.assign(new Error(`451 4.7.1 <${user.email}>: Greylisted`), { responseCode: 451, permanent: false }),
    )
    await deliverDue()
    await makeDue()
    await ctx.db
      .updateTable('notification')
      .set({ expires_at: hoursFromNow(-0.01) })
      .execute()
    const [row] = await notifications()
    expect(await deliverDueWithLog()).toEqual([
      `Benachrichtigung ${row?.id} abgelaufen, letzter Fehler: 451 4.7.1 <[Adresse]>: Greylisted`,
    ])
    expect(ctx.mailer.sent).toHaveLength(0)
    const [n] = await notifications()
    expect(n).toMatchObject({ email_result: 'skipped', last_error: `451 4.7.1 <${user.email}>: Greylisted` })
    expect(n?.done_at).not.toBeNull()
  })

  it('hält den Durchgang bei einer fehlerhaften Zeile nicht an und gibt sie nach der Höchstzahl an Versuchen auf', async () => {
    const { user } = await setup()
    // Ohne Angaben zur Schicht lässt sich die Nachricht nicht formulieren.
    const broken = await enqueueNotification(ctx.db, { userId: user.id, kind: 'assignment_rejected', data: {} })
    await makeDue()
    await enqueueNotification(ctx.db, { userId: user.id, kind: 'test' })
    const byId = async () => (await notifications()).find((n) => n.id === broken)

    expect(await deliverDue()).toBe(2)
    expect(ctx.mailer.sent.map((m) => m.subject)).toEqual(['Test-Benachrichtigung der Helfer-App'])
    const first = await byId()
    expect(first).toMatchObject({ attempts: 1, email_result: null, done_at: null })
    expect(minutesUntil(first?.next_attempt_at)).toBeCloseTo(1, 1)

    await ctx.db
      .updateTable('notification')
      .set({ attempts: MAX_ATTEMPTS - 1, next_attempt_at: hoursFromNow(-1) })
      .execute()
    expect(await deliverDue()).toBe(1)
    expect(await byId()).toMatchObject({ attempts: MAX_ATTEMPTS, email_result: 'failed', done_at: expect.any(String) })
  })

  it('beendet eine Benachrichtigung nach vielen Mailversuchen nicht wegen einer kurzen Störung der Datenbank', async () => {
    await setup()
    await scheduleShiftReminders(ctx.db, 120)
    await ctx.db
      .updateTable('notification')
      .set({ attempts: 2 * MAX_ATTEMPTS, push_result: 'no_subscription', email_reason: 'push_not_accepted' })
      .execute()
    // Die Störung trifft die erste Abfrage nach der Übernahme.
    let queries = 0
    const db = ctx.db.withPlugin({
      transformQuery: (args) => {
        queries += 1
        if (queries === 2) throw new Error('Connection terminated unexpectedly')
        return args.node
      },
      transformResult: async (args) => args.result,
    })
    expect(await processDueNotifications({ ...notifyDeps(ctx.app), db, log: () => {} })).toBe(1)
    const [n] = await notifications()
    expect(n).toMatchObject({ email_result: null, last_error: 'Connection terminated unexpectedly', done_at: null })
    await makeDue()
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(1)
  })

  it('stellt abgelaufene Benachrichtigungen nicht mehr zu', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id)
    await enqueueNotification(ctx.db, { userId: user.id, kind: 'test', expiresAt: hoursFromNow(-1) })
    await deliverDue()
    expect(push.calls).toHaveLength(0)
    expect(ctx.mailer.sent).toHaveLength(0)
    const [n] = await notifications()
    expect(n).toMatchObject({ push_result: 'skipped', email_result: 'skipped', last_error: 'expired' })
  })

  it('schickt keine E-Mail mehr, wenn die Benachrichtigung abläuft, während der Server auf die Bestätigung wartet', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id)
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    expect((await notifications())[0]).toMatchObject({ push_result: 'sent', email_reason: null, done_at: null })
    // Die Schicht hat begonnen, bevor die Frist für die Bestätigung um war.
    await ctx.db
      .updateTable('notification')
      .set({ expires_at: hoursFromNow(-0.01) })
      .execute()
    await passAckDeadline()
    expect(await deliverDue()).toBe(1)
    expect(push.calls).toHaveLength(1)
    expect(ctx.mailer.sent).toHaveLength(0)
    const [n] = await notifications()
    expect(n).toMatchObject({ push_result: 'sent', email_result: 'skipped', email_reason: null, last_error: 'expired' })
    expect(n?.done_at).not.toBeNull()
  })

  it('stellt bei gleichzeitigen Durchläufen jede Benachrichtigung nur einmal zu', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id, { consecutive_unacked: UNRELIABLE_AFTER })
    for (let i = 0; i < 8; i++) await enqueueNotification(ctx.db, { userId: user.id, kind: 'test' })
    const [a, b] = await Promise.all([deliverDue(), deliverDue()])
    expect((a ?? 0) + (b ?? 0)).toBe(8)
    expect(ctx.mailer.sent).toHaveLength(8)
    expect(push.calls).toHaveLength(8)
    expect(await ctx.db.selectFrom('push_delivery').selectAll().execute()).toHaveLength(8)
  })

  it('übernimmt je Schritt nur eine Benachrichtigung, die übrigen bleiben bis dahin frei', async () => {
    const { user } = await setup()
    await addDevice(ctx.db, user.id, { consecutive_unacked: UNRELIABLE_AFTER })
    for (let i = 0; i < 3; i++) await enqueueNotification(ctx.db, { userId: user.id, kind: 'test' })
    // Während eine Benachrichtigung zugestellt wird: Wie viele sind noch nicht übernommen und weiter fällig?
    const stillFree: number[] = []
    push.respond(async () => {
      const free = await ctx.db
        .selectFrom('notification')
        .select('id')
        .where('attempts', '=', 0)
        .where('next_attempt_at', '<=', sql<string>`now()`)
        .execute()
      stillFree.push(free.length)
      return ACCEPTED
    })
    expect(await deliverDue()).toBe(3)
    expect(stillFree).toEqual([2, 1, 0])
    expect(ctx.mailer.sent).toHaveLength(3)
  })

  it('begrenzt einen Durchgang auf die angegebene Zeit, der Rest folgt im nächsten', async () => {
    const { user } = await setup()
    for (let i = 0; i < 5; i++) await enqueueNotification(ctx.db, { userId: user.id, kind: 'test' })
    // Die erste Mail dauert länger als der Durchgang. Sie wird noch fertig, danach kommt keine Zeile mehr dazu.
    const send = vi.spyOn(ctx.app.mailer, 'send').mockImplementationOnce(() => new Promise((r) => setTimeout(r, 300)))
    expect(await processDueNotifications(notifyDeps(ctx.app), { maxMs: 250 })).toBe(1)
    expect(send).toHaveBeenCalledTimes(1)
    expect((await notifications()).filter((n) => n.attempts === 0)).toHaveLength(4)
    expect(await deliverDue()).toBe(4)
  })

  it('stellt neue Benachrichtigungen vor der Wiederholung gescheiterter E-Mails zu', async () => {
    const { user } = await setup()
    for (let i = 0; i < 2; i++) await enqueueNotification(ctx.db, { userId: user.id, kind: 'test' })
    ctx.mailer.failNext(mailServerDown(), mailServerDown())
    await deliverDue()
    await makeDue()
    await scheduleShiftReminders(ctx.db, 120)
    expect(await deliverDue()).toBe(3)
    expect(ctx.mailer.sent.map((m) => m.subject)).toEqual([
      expect.stringMatching(/^Erinnerung/),
      'Test-Benachrichtigung der Helfer-App',
      'Test-Benachrichtigung der Helfer-App',
    ])
  })

  it('stellt eine Notfall-Einteilung vor älteren Benachrichtigungen zu', async () => {
    const { user, assignment } = await setup({ startsInHours: 24 })
    for (let i = 0; i < 3; i++) await enqueueNotification(ctx.db, { userId: user.id, kind: 'test' })
    await ctx.db
      .updateTable('notification')
      .set({ next_attempt_at: hoursFromNow(-1) })
      .execute()
    const snapshot = await loadShiftSnapshot(ctx.db, assignment.id)
    if (!snapshot) throw new Error('Einteilung fehlt')
    const { status: _status, userId: _userId, ...data } = snapshot
    await enqueueNotification(ctx.db, {
      userId: user.id,
      kind: 'assignment_added',
      data: { ...data, source: 'emergency' },
    })
    // Dieselbe Einteilung durch die Orga, ohne Notfall: kein Vorrang.
    await enqueueNotification(ctx.db, { userId: user.id, kind: 'assignment_added', data: { ...data, source: 'orga' } })
    expect(await deliverDue()).toBe(5)
    const subjects = ctx.mailer.sent.map((m) => m.subject)
    expect(subjects[0]).toMatch(/^Dringend: Du bist für eine Schicht eingeteilt/)
    expect(subjects.slice(1, 4)).toEqual(Array(3).fill('Test-Benachrichtigung der Helfer-App'))
    expect(subjects[4]).toMatch(/^Du bist für eine Schicht eingeteilt/)
  })

  it('versucht den Push neuer Nachrichten vor Wiederholungen von Notfall-E-Mails', async () => {
    const { user, assignment } = await setup({ startsInHours: 24 })
    const snapshot = await loadShiftSnapshot(ctx.db, assignment.id)
    if (!snapshot) throw new Error('Einteilung fehlt')
    const { status: _status, userId: _userId, ...data } = snapshot
    const emergency = {
      userId: user.id,
      kind: 'assignment_added' as const,
      data: { ...data, source: 'emergency' as const },
    }
    // Ihr Push ist raus, der Mailserver war gestört.
    await enqueueNotification(ctx.db, emergency)
    await ctx.db
      .updateTable('notification')
      .set({ push_result: 'sent', email_reason: 'urgent', attempts: 3, next_attempt_at: hoursFromNow(-1) })
      .execute()
    await enqueueNotification(ctx.db, { userId: user.id, kind: 'test' })
    await enqueueNotification(ctx.db, emergency)
    expect(await deliverDue()).toBe(3)
    expect(ctx.mailer.sent.map((m) => m.subject.split(':')[0])).toEqual([
      'Dringend',
      'Test-Benachrichtigung der Helfer-App',
      'Dringend',
    ])
  })

  it('löscht erledigte Benachrichtigungen nach der Aufbewahrungsfrist', async () => {
    const { user } = await setup()
    const old = await enqueueNotification(ctx.db, { userId: user.id, kind: 'test' })
    const recent = await enqueueNotification(ctx.db, { userId: user.id, kind: 'test' })
    const open = await enqueueNotification(ctx.db, { userId: user.id, kind: 'test' })
    await ctx.db
      .updateTable('notification')
      .set({ done_at: sql<string>`now() - interval '100 days'` })
      .where('id', '=', old ?? '')
      .execute()
    await ctx.db
      .updateTable('notification')
      .set({ done_at: sql<string>`now() - interval '10 days'` })
      .where('id', '=', recent ?? '')
      .execute()
    const daysAgo = (days: number) => sql<string>`now() - make_interval(days => ${days})`
    await ctx.db
      .insertInto('push_endpoint_gone')
      .values([
        { subscription_hash: 'alt', gone_at: daysAgo(100) },
        { subscription_hash: 'neu', gone_at: daysAgo(10) },
      ])
      .execute()
    expect(await deleteOldNotifications(ctx.db)).toBe(1)
    const gone = await ctx.db.selectFrom('push_endpoint_gone').select('subscription_hash').execute()
    expect(gone).toEqual([{ subscription_hash: 'neu' }])
    const ids = (await notifications()).map((n) => n.id).sort()
    expect(ids).toEqual([recent, open].sort())
  })
})

describe('Benachrichtigungen bei Ereignissen', () => {
  async function waitForNotifications(count: number) {
    await vi.waitFor(async () => expect(await notifications()).toHaveLength(count))
  }

  it('meldet Freigabe und Ablehnung durch die Bereichsleitung', async () => {
    const { user, assignment, shift } = await setup({ startsInHours: 24 })
    ctx.app.events.emit('assignment.decided', {
      assignmentId: assignment.id,
      shiftId: shift.id,
      userId: user.id,
      approved: true,
    })
    await waitForNotifications(1)
    // Doppeltes Ereignis ergibt keine zweite Nachricht
    ctx.app.events.emit('assignment.decided', {
      assignmentId: assignment.id,
      shiftId: shift.id,
      userId: user.id,
      approved: true,
    })
    await deliverDue()
    expect(ctx.mailer.sent.map((m) => m.subject)).toEqual([expect.stringMatching(/^Deine Schicht ist bestätigt/)])

    const other = await setup({ startsInHours: 24 })
    ctx.app.events.emit('assignment.decided', {
      assignmentId: other.assignment.id,
      shiftId: other.shift.id,
      userId: other.user.id,
      approved: false,
    })
    await waitForNotifications(2)
    await deliverDue()
    expect(ctx.mailer.sent.at(-1)?.subject).toMatch(/^Deine Eintragung wurde nicht bestätigt/)
    expect(ctx.mailer.sent.at(-1)?.text).toContain('/helfer/schichten')
  })

  it('meldet Einteilung durch die Orga, nicht aber eigene Eintragungen', async () => {
    const { user, assignment, shift } = await setup({ startsInHours: 24 })
    ctx.app.events.emit('assignment.created', {
      assignmentId: assignment.id,
      shiftId: shift.id,
      userId: user.id,
      status: 'confirmed',
      source: 'self',
    })
    ctx.app.events.emit('assignment.created', {
      assignmentId: assignment.id,
      shiftId: shift.id,
      userId: user.id,
      status: 'confirmed',
      source: 'emergency',
    })
    await waitForNotifications(1)
    // Notfall-Einteilung: Push und E-Mail gleichzeitig, ohne auf die Bestätigung zu warten.
    await addDevice(ctx.db, user.id)
    await deliverDue()
    expect(push.calls).toHaveLength(1)
    expect(push.calls[0]?.request.urgency).toBe('high')
    expect(ctx.mailer.sent).toHaveLength(1)
    expect(ctx.mailer.sent[0]?.subject).toMatch(/^Dringend: Du bist für eine Schicht eingeteilt/)
    expect((await notifications())[0]).toMatchObject({ push_result: 'sent', email_reason: 'urgent' })
    // Der Push wurde angenommen: Die E-Mail begründet sich mit der Dringlichkeit, nicht mit fehlendem Push.
    expect(ctx.mailer.sent[0]?.text).toContain('weil dringende Einteilungen immer auch per E-Mail kommen.')
    expect(ctx.mailer.sent[0]?.text).not.toContain('keine Push-Mitteilungen eingerichtet')
  })

  it('meldet Austragen durch andere, nicht aber eigenes Austragen über die App', async () => {
    const { user, assignment, shift } = await setup({ startsInHours: 24 })
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/assignments/${assignment.id}/cancel`,
      headers: { cookie: user.cookie },
    })
    expect(res.statusCode).toBe(204)
    await new Promise((r) => setTimeout(r, 50))
    expect(await notifications()).toHaveLength(0)

    const orga = await registerUser(ctx.app)
    ctx.app.events.emit('assignment.cancelled', {
      assignmentId: assignment.id,
      shiftId: shift.id,
      userId: user.id,
      byUserId: orga.id,
    })
    await waitForNotifications(1)
    await deliverDue()
    expect(ctx.mailer.sent.map((m) => m.to)).toEqual([user.email])
    expect(ctx.mailer.sent[0]?.subject).toMatch(/^Du bist aus einer Schicht ausgetragen/)
  })

  it('schickt Einteilung und Austragung sofort auch per E-Mail, wenn die Schicht gleich beginnt', async () => {
    // Beginn in 5 Minuten: Die Nachricht gilt bis zum Schichtende, nützt aber nur vor dem Beginn.
    const { user, assignment, shift } = await setup({ startsInHours: 5 / 60 })
    await addDevice(ctx.db, user.id)
    const event = { assignmentId: assignment.id, shiftId: shift.id, userId: user.id }
    ctx.app.events.emit('assignment.created', { ...event, status: 'confirmed', source: 'orga' })
    ctx.app.events.emit('assignment.cancelled', { ...event, byUserId: 'orga' })
    await waitForNotifications(2)
    await deliverDue()
    expect(push.calls).toHaveLength(2)
    expect(ctx.mailer.sent).toHaveLength(2)
    expect((await notifications()).map((n) => n.email_reason)).toEqual(['short_notice', 'short_notice'])
    expect(ctx.mailer.sent[0]?.text).toContain('weil zu wenig Zeit bleibt')
  })

  it('wartet nach dem Schichtbeginn wieder auf die Bestätigung, solange bis zum Schichtende Zeit bleibt', async () => {
    const { user, assignment, shift } = await setup({ startsInHours: -0.1 })
    await addDevice(ctx.db, user.id)
    ctx.app.events.emit('assignment.created', {
      assignmentId: assignment.id,
      shiftId: shift.id,
      userId: user.id,
      status: 'confirmed',
      source: 'orga',
    })
    await waitForNotifications(1)
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(0)
    expect((await notifications())[0]).toMatchObject({ push_result: 'sent', email_reason: null, done_at: null })
  })

  it('schickt nach dem Schichtbeginn sofort auch eine E-Mail, wenn die Schicht gleich endet', async () => {
    // Noch 6 Minuten bis zum Schichtende, die Frist für die Bestätigung beträgt 10 Minuten.
    const { user, assignment, shift } = await setup({ startsInHours: -1.9 })
    await addDevice(ctx.db, user.id)
    ctx.app.events.emit('assignment.created', {
      assignmentId: assignment.id,
      shiftId: shift.id,
      userId: user.id,
      status: 'confirmed',
      source: 'orga',
    })
    await waitForNotifications(1)
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(1)
    expect((await notifications())[0]).toMatchObject({ push_result: 'sent', email_reason: 'short_notice' })
  })

  it('verwirft „ausgetragen“ und „nicht bestätigt“, wenn die Person inzwischen wieder in der Schicht ist', async () => {
    const { user, assignment, shift } = await setup({ startsInHours: 24 })
    await addDevice(ctx.db, user.id)
    await ctx.db.updateTable('shift_assignment').set({ status: 'cancelled' }).where('id', '=', assignment.id).execute()
    const event = { assignmentId: assignment.id, shiftId: shift.id, userId: user.id }
    ctx.app.events.emit('assignment.cancelled', { ...event, byUserId: 'orga' })
    ctx.app.events.emit('assignment.decided', { ...event, approved: false })
    await waitForNotifications(2)
    // Beide Pushes gehen raus, das Gerät bestätigt nicht. Die Person sieht es in der App und trägt sich wieder ein.
    await deliverDue()
    expect(push.calls).toHaveLength(2)
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/shifts/${shift.id}/signup`,
      headers: { cookie: user.cookie },
    })
    expect(res.statusCode).toBe(201)
    await passAckDeadline()
    expect(await deliverDue()).toBe(2)
    expect(ctx.mailer.sent).toHaveLength(0)
    expect((await notifications()).map((n) => [n.email_result, n.last_error])).toEqual([
      ['skipped', 'assigned_again'],
      ['skipped', 'assigned_again'],
    ])
  })

  it('meldet das Austragen, wenn die Person in dieser Schicht nicht mehr eingeteilt ist', async () => {
    const { user, assignment, shift, area } = await setup({ startsInHours: 24 })
    await ctx.db.updateTable('shift_assignment').set({ status: 'cancelled' }).where('id', '=', assignment.id).execute()
    const otherShift = await createShift(ctx.db, area.id, { starts_at: hoursFromNow(30), ends_at: hoursFromNow(32) })
    const other = await registerUser(ctx.app)
    // Nichts davon überholt die Nachricht: eine andere Schicht, eine andere Person, eine frühere stornierte Einteilung.
    await ctx.db
      .insertInto('shift_assignment')
      .values([
        { shift_id: otherShift.id, user_id: user.id, status: 'confirmed', source: 'self' },
        { shift_id: shift.id, user_id: other.id, status: 'confirmed', source: 'self' },
        { shift_id: shift.id, user_id: user.id, status: 'cancelled', source: 'self' },
      ])
      .execute()
    ctx.app.events.emit('assignment.cancelled', {
      assignmentId: assignment.id,
      shiftId: shift.id,
      userId: user.id,
      byUserId: other.id,
    })
    await waitForNotifications(1)
    await deliverDue()
    expect(ctx.mailer.sent.map((m) => m.subject)).toEqual([expect.stringMatching(/^Du bist aus einer Schicht/)])
  })

  it('nennt bei Einteilung und Freigabe die aktuelle Zeit, wenn die Schicht inzwischen verschoben ist', async () => {
    const { user, assignment, shift } = await setup({ startsInHours: 24 })
    const event = { assignmentId: assignment.id, shiftId: shift.id, userId: user.id }
    ctx.app.events.emit('assignment.created', { ...event, status: 'confirmed', source: 'emergency' })
    ctx.app.events.emit('assignment.decided', { ...event, approved: true })
    await waitForNotifications(2)
    const moved = { starts_at: hoursFromNow(20), ends_at: hoursFromNow(22) }
    await ctx.db.updateTable('shift').set(moved).where('id', '=', shift.id).execute()
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(2)
    for (const mail of ctx.mailer.sent) expect(mail.text).toContain(formatShiftTime(moved.starts_at, moved.ends_at))
    // Dass es eine Notfall-Einteilung ist, steht nur in den Angaben zum Ereignis.
    expect(ctx.mailer.sent[0]?.subject).toMatch(/^Dringend: /)
  })

  it('wartet bei einer Einteilung durch die Orga mit viel Vorlauf und verwirft sie nach einer Stornierung', async () => {
    const { user, assignment, shift } = await setup({ startsInHours: 72 })
    await addDevice(ctx.db, user.id)
    const event = { assignmentId: assignment.id, shiftId: shift.id, userId: user.id, source: 'orga' } as const
    // Eine noch nicht freigegebene Einteilung löst nichts aus.
    ctx.app.events.emit('assignment.created', { ...event, status: 'pending_approval' })
    await new Promise((r) => setTimeout(r, 50))
    expect(await notifications()).toHaveLength(0)

    ctx.app.events.emit('assignment.created', { ...event, status: 'confirmed' })
    await waitForNotifications(1)
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(0)
    expect(push.calls).toHaveLength(1)
    expect(push.calls[0]?.request).toMatchObject({
      urgency: 'normal',
      topic: pushTopic(`assignment:${assignment.id}`),
    })
    const [n] = await notifications()
    expect(n).toMatchObject({ push_result: 'sent', email_reason: null, done_at: null })
    expect(new Date(n?.expires_at ?? 0).getTime()).toBe(new Date(shift.ends_at).getTime())

    await ctx.db.updateTable('shift_assignment').set({ status: 'cancelled' }).where('id', '=', assignment.id).execute()
    await passAckDeadline()
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(0)
    expect((await notifications())[0]).toMatchObject({ email_result: 'skipped', last_error: 'assignment_inactive' })
  })

  it('schickt nach der Frist keine Zusage mehr, wenn die Freigabe inzwischen zurückgenommen ist', async () => {
    const { user, assignment, shift } = await setup({ startsInHours: 72 })
    await addDevice(ctx.db, user.id)
    const event = { assignmentId: assignment.id, shiftId: shift.id, userId: user.id }
    ctx.app.events.emit('assignment.decided', { ...event, approved: true })
    await waitForNotifications(1)
    await deliverDue()
    expect(push.calls).toHaveLength(1)
    const status = 'pending_approval'
    await ctx.db.updateTable('shift_assignment').set({ status }).where('id', '=', assignment.id).execute()
    ctx.app.events.emit('assignment.reopened', event)
    await waitForNotifications(2)
    await passAckDeadline()
    await deliverDue()
    // Den Push zur Zusage hat die Person vielleicht schon gesehen, deshalb geht die Rücknahme auch raus.
    expect(push.calls).toHaveLength(2)
    expect(push.calls[1]?.request.payload).toContain('Doch noch nicht bestätigt')
    expect(await notifications()).toMatchObject([
      { kind: 'assignment_approved', email_result: 'skipped', last_error: 'assignment_inactive' },
      { kind: 'assignment_reopened', push_result: 'sent' },
    ])
    expect(ctx.mailer.sent.map((m) => m.subject).filter((s) => !s.includes('doch noch nicht'))).toEqual([])
    // Auch die Rücknahme kommt ohne Bestätigung des Geräts zusätzlich per E-Mail.
    await passAckDeadline()
    await deliverDue()
    expect(ctx.mailer.sent.map((m) => m.subject)).toEqual([expect.stringContaining('doch noch nicht bestätigt')])
  })

  it('schickt die Ersatz-E-Mail nur zur geltenden Freigabe', async () => {
    const { user, assignment, shift } = await setup({ startsInHours: 72 })
    await addDevice(ctx.db, user.id)
    const approve = async (count: number) => {
      const decided_at = new Date().toISOString()
      await ctx.db.updateTable('shift_assignment').set({ decided_at }).where('id', '=', assignment.id).execute()
      const event = { assignmentId: assignment.id, shiftId: shift.id, userId: user.id, approved: true }
      ctx.app.events.emit('assignment.decided', event)
      await waitForNotifications(count)
      await deliverDue()
    }
    // Freigegeben, zurückgenommen und wieder freigegeben, bevor das Gerät etwas bestätigt hat
    await approve(1)
    await approve(2)
    expect(push.calls).toHaveLength(2)
    await passAckDeadline()
    await deliverDue()
    expect(await notifications()).toMatchObject([
      { email_result: 'skipped', last_error: 'decided_again' },
      { email_result: 'sent' },
    ])
    expect(ctx.mailer.sent).toHaveLength(1)
  })

  it('verwirft eine Freigabe-Nachricht, wenn die Einteilung inzwischen storniert ist', async () => {
    const { user, assignment, shift } = await setup({ startsInHours: 24 })
    ctx.app.events.emit('assignment.decided', {
      assignmentId: assignment.id,
      shiftId: shift.id,
      userId: user.id,
      approved: true,
    })
    await waitForNotifications(1)
    await ctx.db.updateTable('shift_assignment').set({ status: 'cancelled' }).where('id', '=', assignment.id).execute()
    await deliverDue()
    expect(ctx.mailer.sent).toHaveLength(0)
  })

  it('schickt bei eigener Eintragung über die App keine Nachricht', async () => {
    const festival = await createFestival(ctx.db)
    const area = await createArea(ctx.db, festival.id)
    const shift = await createShift(ctx.db, area.id)
    const user = await registerUser(ctx.app)
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/shifts/${shift.id}/signup`,
      headers: { cookie: user.cookie },
    })
    expect(res.statusCode).toBe(201)
    await new Promise((r) => setTimeout(r, 50))
    expect(await notifications()).toHaveLength(0)
  })
})

describe('Einstellungen und Test-Benachrichtigung im Profil', () => {
  it('liefert die Einstellung und lehnt ungültige Werte ab', async () => {
    const user = await registerUser(ctx.app)
    const me = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: user.cookie } })
    expect(me.json().user.notifyEmail).toBe('fallback')
    const bad = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/me',
      headers: { cookie: user.cookie },
      payload: { notifyEmail: 'never' },
    })
    expect(bad.statusCode).toBe(400)
  })

  it('schickt eine Test-Benachrichtigung sofort und nennt den Weg', async () => {
    const user = await registerUser(ctx.app)
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/me/notifications/test',
      headers: { cookie: user.cookie },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ push: 'no_subscription', email: 'sent' })
    expect(ctx.mailer.sent.map((m) => [m.to, m.subject])).toEqual([
      [user.email, 'Test-Benachrichtigung der Helfer-App'],
    ])

    await addDevice(ctx.db, user.id)
    const viaPush = await ctx.app.inject({
      method: 'POST',
      url: '/api/me/notifications/test',
      headers: { cookie: user.cookie },
    })
    expect(viaPush.json()).toEqual({ push: 'sent', email: 'pending' })
    expect(push.calls[0]?.request.urgency).toBe('high')
    // Kürzere Frist für den Test: 2 Minuten
    const test = await ctx.db
      .selectFrom('notification')
      .select('ack_deadline_at')
      .where('push_result', '=', 'sent')
      .executeTakeFirstOrThrow()
    expect(new Date(test.ack_deadline_at ?? 0).getTime()).toBeLessThanOrEqual(Date.now() + 2 * 60_000)

    const anonymous = await ctx.app.inject({ method: 'POST', url: '/api/me/notifications/test' })
    expect(anonymous.statusCode).toBe(401)
  })

  it('stellt mit der Test-Benachrichtigung nur diese zu, nicht andere fällige', async () => {
    const { user } = await setup()
    await scheduleShiftReminders(ctx.db, 120)
    await ctx.app.inject({ method: 'POST', url: '/api/me/notifications/test', headers: { cookie: user.cookie } })
    expect(ctx.mailer.sent.map((m) => m.subject)).toEqual(['Test-Benachrichtigung der Helfer-App'])
  })

  it('nimmt Benachrichtigungen in die Datenauskunft auf', async () => {
    const user = await registerUser(ctx.app)
    await ctx.app.inject({ method: 'POST', url: '/api/me/notifications/test', headers: { cookie: user.cookie } })
    const res = await ctx.app.inject({ method: 'GET', url: '/api/me/export', headers: { cookie: user.cookie } })
    expect(res.json().notifications).toEqual([
      expect.objectContaining({
        kind: 'test',
        pushResult: 'no_subscription',
        emailResult: 'sent',
        emailReason: 'push_not_accepted',
        deliveries: [],
      }),
    ])
  })

  it('nennt in der Datenauskunft Angaben, Ablauf und Zustellungen je Gerät, aber nichts, womit sich ein Abo übernehmen ließe', async () => {
    const { user, shift } = await setup()
    const device = await addDevice(ctx.db, user.id, { installation_id: crypto.randomUUID() })
    // Benachrichtigung einer anderen Person: darf in der Auskunft nicht auftauchen.
    const other = await setup()
    await addDevice(ctx.db, other.user.id)
    await scheduleShiftReminders(ctx.db, 120)
    await deliverDue()
    const mine = push.calls.find((c) => c.target.endpoint === device.endpoint)
    await acknowledgeDelivery(ctx.db, ackIdOf(mine))

    const res = await ctx.app.inject({ method: 'GET', url: '/api/me/export', headers: { cookie: user.cookie } })
    const body = res.json()
    expect(body.notifications).toHaveLength(1)
    const [n] = body.notifications
    expect(n).toMatchObject({
      kind: 'shift_reminder',
      pushResult: 'sent',
      emailResult: 'not_needed',
      data: { startsAt: expect.any(String) },
    })
    expect(new Date(n.data.startsAt).getTime()).toBe(new Date(shift.starts_at).getTime())
    expect(new Date(n.expiresAt).getTime()).toBe(new Date(shift.starts_at).getTime())
    expect(n.deliveries).toEqual([{ status: 'acked', createdAt: expect.any(String), ackedAt: expect.any(String) }])

    expect(body.pushSubscriptions).toEqual([
      {
        pushService: 'fcm.googleapis.com',
        createdAt: expect.any(String),
        lastSuccessAt: expect.any(String),
        lastAckAt: expect.any(String),
        lastSeenAt: null,
      },
    ])
    // Weder Adresse, Schlüssel und Installationskennung des Abos noch das Bestätigungs-Token stehen in der Datei.
    for (const secret of [device.endpoint, device.p256dh, device.auth, device.installation_id, ackIdOf(mine)]) {
      expect(res.body).not.toContain(secret)
    }
  })
})

describe('Hintergrundarbeit', () => {
  it('plant und verschickt Erinnerungen ohne äußeren Anstoß und hält sauber an', async () => {
    await setup()
    const jobs = startNotificationJobs(ctx.app, { tickMs: 20, scheduleEveryMs: 0 })
    try {
      await vi.waitFor(() => expect(ctx.mailer.sent).toHaveLength(1), { timeout: 3000 })
    } finally {
      await jobs.stop()
    }
    expect(ctx.mailer.sent[0]?.subject).toMatch(/^Erinnerung/)
  })

  it('zählt verpasste Bestätigungen und löscht alte Benachrichtigungen und Scans', async () => {
    const { user, assignment } = await setup()
    const device = await addDevice(ctx.db, user.id)
    await enqueueNotification(ctx.db, { userId: user.id, kind: 'test' })
    await deliverDue()
    await passAckDeadline()
    const old = await enqueueNotification(ctx.db, { userId: user.id, kind: 'test' })
    await ctx.db
      .updateTable('notification')
      .set({ done_at: sql<string>`now() - interval '100 days'` })
      .where('id', '=', old ?? '')
      .execute()
    await ctx.db
      .insertInto('scan_event')
      .values({
        client_id: randomUUID(),
        assignment_id: assignment.id,
        type: 'check_in',
        scanned_at: hoursFromNow(-8 * 24),
        scanned_by: user.id,
        received_at: hoursFromNow(-8 * 24),
      })
      .execute()
    const jobs = startNotificationJobs(ctx.app, { tickMs: 20 })
    try {
      await vi.waitFor(
        async () => {
          const sub = await ctx.db
            .selectFrom('push_subscription')
            .select('consecutive_unacked')
            .where('id', '=', device.id)
            .executeTakeFirst()
          expect(sub?.consecutive_unacked).toBe(1)
          expect((await notifications()).map((n) => n.id)).not.toContain(old)
          expect(await ctx.db.selectFrom('scan_event').select('client_id').execute()).toEqual([])
        },
        { timeout: 3000 },
      )
    } finally {
      await jobs.stop()
    }
  })

  it('läuft mit dem Server und stellt nach einem Ereignis gleich zu, ohne auf den Takt zu warten', async () => {
    const { user, assignment, shift } = await setup({ startsInHours: 24 })
    const app = await buildApp({
      config: { ...ctx.app.config, PUSH_ACK_MINUTES: 7 },
      db: ctx.db,
      mailer: ctx.mailer,
      pushTransport: null,
      jobs: true,
    })
    expect(notifyDeps(app).ackMinutes).toBe(7)
    await app.ready()
    try {
      // Den ersten Durchgang abwarten. Der nächste Takt käme erst nach 15 Sekunden.
      await new Promise((r) => setTimeout(r, 300))
      app.events.emit('assignment.created', {
        assignmentId: assignment.id,
        shiftId: shift.id,
        userId: user.id,
        status: 'confirmed',
        source: 'orga',
      })
      await vi.waitFor(() => expect(ctx.mailer.sent).toHaveLength(1), { timeout: 3000 })
    } finally {
      await app.close()
    }
  })

  it('plant neue Erinnerungen auch dann, wenn sich hinter einem langsamen Mailserver E-Mails stauen', async () => {
    const { user, assignment } = await setup({ status: 'cancelled' })
    await addDevice(ctx.db, user.id)
    const waiting = await registerUser(ctx.app)
    // 20 E-Mails, die schon einmal gescheitert sind und jetzt wieder fällig werden.
    for (let i = 0; i < 20; i++) {
      await enqueueNotification(ctx.db, { userId: waiting.id, kind: 'test' })
      ctx.mailer.failNext(mailServerDown())
    }
    await deliverDue()
    await makeDue()
    const send = vi.spyOn(ctx.app.mailer, 'send').mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 100))
      throw mailServerDown()
    })
    // Kein weiterer Takt: Der Rest muss aus den Durchgängen kommen, die direkt aufeinander folgen.
    const jobs = startNotificationJobs(ctx.app, { tickMs: 3600_000, scheduleEveryMs: 0, passMs: 150 })
    try {
      await vi.waitFor(() => expect(send).toHaveBeenCalled(), { timeout: 3000 })
      // Erst jetzt ist die Einteilung bestätigt und die Erinnerung fällig.
      await ctx.db
        .updateTable('shift_assignment')
        .set({ status: 'confirmed' })
        .where('id', '=', assignment.id)
        .execute()
      await vi.waitFor(() => expect(push.calls).toHaveLength(1), { timeout: 5000, interval: 10 })
      expect(send.mock.calls.length).toBeLessThan(10)
      // Die übrigen E-Mails folgen ohne weiteren Anstoß.
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(20), { timeout: 8000 })
    } finally {
      await jobs.stop()
    }
  })

  it('wartet auf den nächsten Takt, wenn nichts fällig ist', async () => {
    // Jeder Durchgang räumt hier auf, daran lassen sie sich zählen.
    const deletes = vi.spyOn(ctx.db, 'deleteFrom')
    const passes = () => deletes.mock.calls.filter(([table]) => table === 'notification').length
    const jobs = startNotificationJobs(ctx.app, { tickMs: 3600_000, cleanupEveryMs: 0 })
    try {
      await vi.waitFor(() => expect(passes()).toBeGreaterThan(0), { timeout: 3000 })
      await new Promise((r) => setTimeout(r, 200))
      expect(passes()).toBe(1)
    } finally {
      await jobs.stop()
    }
  })

  it('stellt beim Anhalten nur die laufende Benachrichtigung fertig zu', async () => {
    const user = await registerUser(ctx.app)
    for (let i = 0; i < 5; i++) await enqueueNotification(ctx.db, { userId: user.id, kind: 'test' })
    // Die erste Mail bleibt hängen, bis der Test sie freigibt.
    let release = () => {}
    const send = vi.spyOn(ctx.app.mailer, 'send').mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
    )
    const jobs = startNotificationJobs(ctx.app, { tickMs: 20 })
    await vi.waitFor(() => expect(send).toHaveBeenCalled(), { timeout: 3000 })
    const stopped = jobs.stop()
    release()
    await stopped
    expect(send).toHaveBeenCalledTimes(1)
    const rows = await notifications()
    expect(rows.filter((n) => n.email_result === 'sent')).toHaveLength(1)
    // Die übrigen sind frei, der nächste Prozess kann sie sofort übernehmen.
    expect(rows.filter((n) => n.attempts === 0 && n.done_at === null)).toHaveLength(4)
  })
})
