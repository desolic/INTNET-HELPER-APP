import { sql } from 'kysely'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from '../src/db/index.js'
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
  UNRELIABLE_AFTER,
} from '../src/modules/push/service.js'
import { createArea, createFestival, createShift, hoursFromNow, registerUser, useTestApp } from './helpers.js'
import { ACCEPTED, ackIdOf, addDevice, createFakePush } from './push-fake.js'

const push = createFakePush()
const ctx = useTestApp({ pushTransport: push.transport })
beforeEach(() => push.reset())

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

async function notifications() {
  return ctx.db.selectFrom('notification').selectAll().orderBy('created_at').execute()
}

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
    ctx.mailer.failNext(Object.assign(new Error('Mailbox unavailable'), { responseCode: 550, permanent: true }))
    await deliverDue()
    const [n] = await notifications()
    expect(n).toMatchObject({ email_result: 'failed', last_error: 'Mailbox unavailable' })
    expect(n?.done_at).not.toBeNull()
  })

  it('gibt nach der Höchstzahl an Versuchen auf', async () => {
    await setup()
    await scheduleShiftReminders(ctx.db, 120)
    await ctx.db
      .updateTable('notification')
      .set({ attempts: MAX_ATTEMPTS - 1 })
      .execute()
    ctx.mailer.failNext(new Error('Verbindung abgebrochen'))
    await deliverDue()
    const [n] = await notifications()
    expect(n).toMatchObject({ attempts: MAX_ATTEMPTS, email_result: 'failed' })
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

  it('begrenzt einen Durchgang auf die angegebene Zahl, der Rest folgt im nächsten', async () => {
    const { user } = await setup()
    for (let i = 0; i < 5; i++) await enqueueNotification(ctx.db, { userId: user.id, kind: 'test' })
    expect(await processDueNotifications(notifyDeps(ctx.app), 2)).toBe(2)
    expect(ctx.mailer.sent).toHaveLength(2)
    expect(await deliverDue()).toBe(3)
    expect(ctx.mailer.sent).toHaveLength(5)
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
    expect(await deleteOldNotifications(ctx.db)).toBe(1)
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
})
