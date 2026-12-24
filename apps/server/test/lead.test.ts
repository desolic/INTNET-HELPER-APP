import { createHash, randomUUID } from 'node:crypto'
import { HELPER_QR_PREFIX, type ScanInput } from '@roa/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deleteOldScans } from '../src/modules/lead/queries.js'
import { notifyDeps } from '../src/modules/notify/jobs.js'
import { processDueNotifications, scheduleShiftReminders } from '../src/modules/notify/service.js'
import {
  createArea,
  createFestival,
  createShift,
  hoursFromNow,
  makeLead,
  makeOrga,
  registerUser,
  useTestApp,
  waitForLocks,
} from './helpers.js'

const ctx = useTestApp()

type Person = Awaited<ReturnType<typeof registerUser>>

async function setup() {
  const festival = await createFestival(ctx.db)
  const bar = await createArea(ctx.db, festival.id, 'Hauptbar')
  const kitchen = await createArea(ctx.db, festival.id, 'Küche')
  const lead = await registerUser(ctx.app, { displayName: 'Bereichsleitung' })
  await makeLead(ctx.db, lead.id, bar.id)
  const helper = await registerUser(ctx.app, {
    displayName: 'Testhelfer',
    phone: '+49 000 1111111',
    experience: 'Schon gezapft',
  })
  return { festival, bar, kitchen, lead, helper }
}

/** Trägt jemanden direkt in der Datenbank ein, auch in laufende Schichten. */
async function assign(shiftId: number, userId: string, status: 'confirmed' | 'pending_approval' = 'confirmed') {
  const row = await ctx.db
    .insertInto('shift_assignment')
    .values({ shift_id: shiftId, user_id: userId, status, source: 'self' })
    .returning('id')
    .executeTakeFirstOrThrow()
  return row.id
}

/** Schicht von `from` bis `to` Stunden ab jetzt */
const shiftAt = (areaId: number, from: number, to: number, values: Parameters<typeof createShift>[2] = {}) =>
  createShift(ctx.db, areaId, { starts_at: hoursFromNow(from), ends_at: hoursFromNow(to), ...values })

const request = (who: Person | null, method: 'GET' | 'POST', url: string, payload?: object) =>
  ctx.app.inject({ method, url: `/api${url}`, payload, headers: who ? { cookie: who.cookie } : {} })
const overview = (who: Person | null, areaId: number) => request(who, 'GET', `/lead/areas/${areaId}`)
const attendance = (who: Person, id: string, type: 'check_in' | 'check_out', undo = false) =>
  request(who, 'POST', `/lead/assignments/${id}/attendance`, { type, undo })
const decide = (who: Person, id: string, approve: boolean | null) =>
  request(who, 'POST', `/lead/assignments/${id}/decision`, { approve })

async function qrOf(who: Person): Promise<string> {
  return (await request(who, 'GET', '/me/qr')).json().payload
}
async function scan(lead: Person, helper: Person, areaId: number, values: Partial<ScanInput> = {}) {
  const qrPayload = await qrOf(helper)
  const payload = { clientId: randomUUID(), accountId: lead.id, qrPayload, areaId, ageSeconds: 0 }
  return request(lead, 'POST', '/lead/scan', { ...payload, ...values })
}
const notified = () =>
  ctx.db.selectFrom('notification').select(['user_id', 'kind']).orderBy('created_at').orderBy('id').execute()
const code = (res: { json: () => { error: { code: string } } }) => res.json().error.code
const stored = (id: string) =>
  ctx.db.selectFrom('shift_assignment').selectAll().where('id', '=', id).executeTakeFirstOrThrow()

/** Abstand eines gespeicherten Zeitpunkts zu einer Zeit in Stunden ab jetzt, in Sekunden */
const secondsFrom = (value: string | null, hours: number) =>
  Math.abs(Date.parse(value ?? '') - Date.parse(hoursFromNow(hours))) / 1000

describe('Einstellungen', () => {
  const own = useTestApp({ env: { CHECKIN_EARLY_MINUTES: '30', CHECKIN_TOLERANCE_MINUTES: '20' } })

  it('gelten für den Vorlauf und die Frist', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, 0.75, 2)).id, helper.id)
    const headers = { cookie: lead.cookie }
    const res = await own.app.inject({ method: 'GET', url: `/api/lead/areas/${bar.id}`, headers })
    expect(res.json()).toMatchObject({
      toleranceMinutes: 20,
      shifts: [{ assignments: [{ checkInFrom: hoursFromNow(0.25) }] }],
    })
    const early = await own.app.inject({
      method: 'POST',
      url: `/api/lead/assignments/${id}/attendance`,
      headers,
      payload: { type: 'check_in', undo: false },
    })
    expect(code(early)).toBe('too_early')
    const payload = { clientId: randomUUID(), accountId: lead.id, qrPayload: await qrOf(helper), areaId: bar.id }
    const url = '/api/lead/scan'
    const scanned = await own.app.inject({ method: 'POST', url, headers, payload: { ...payload, ageSeconds: 0 } })
    expect(code(scanned)).toBe('no_matching_assignment')
  })
})

describe('Rechte der Bereichsleitung (LH-NF-06)', () => {
  it('zeigt den Bereich nur der eigenen Bereichsleitung und der Orga', async () => {
    const { bar, kitchen, lead, helper } = await setup()
    const orga = await registerUser(ctx.app)
    await makeOrga(ctx.db, orga.id)
    expect((await overview(null, bar.id)).statusCode).toBe(401)
    expect((await overview(helper, bar.id)).statusCode).toBe(403)
    expect((await overview(lead, kitchen.id)).statusCode).toBe(403)
    expect((await overview(lead, bar.id)).statusCode).toBe(200)
    expect((await overview(orga, kitchen.id)).statusCode).toBe(200)
  })

  it('lässt fremde Bereiche weder freigeben noch einchecken noch scannen', async () => {
    const { bar, kitchen, lead, helper } = await setup()
    const shift = await shiftAt(kitchen.id, -0.5, 1)
    const pending = await assign((await shiftAt(kitchen.id, 2, 3)).id, helper.id, 'pending_approval')
    const id = await assign(shift.id, helper.id)
    expect((await decide(lead, pending, true)).statusCode).toBe(403)
    expect((await attendance(lead, id, 'check_in')).statusCode).toBe(403)
    expect((await scan(lead, helper, kitchen.id)).statusCode).toBe(403)
    // Auch nicht über den eigenen Bereich.
    expect((await scan(lead, helper, bar.id)).statusCode).toBe(404)
    // Und Helfer nicht sich selbst.
    expect((await attendance(helper, id, 'check_in')).statusCode).toBe(403)
    expect((await scan(helper, helper, kitchen.id)).statusCode).toBe(403)
    expect(await stored(id)).toMatchObject({ checked_in_at: null })
    expect(await stored(pending)).toMatchObject({ status: 'pending_approval' })
  })

  it('kennt Bereiche früherer Jahre nicht', async () => {
    const { bar, lead } = await setup()
    const old = await createFestival(ctx.db, { year: 2020, is_active: false })
    const area = await createArea(ctx.db, old.id)
    await makeLead(ctx.db, lead.id, area.id)
    expect((await overview(lead, area.id)).statusCode).toBe(403)
    expect((await request(lead, 'GET', '/me')).json().user.leadAreaIds).toEqual([bar.id])
    const orga = await registerUser(ctx.app)
    await makeOrga(ctx.db, orga.id)
    expect((await overview(orga, area.id)).statusCode).toBe(404)
  })
})

describe('Übersicht (LH-F-80)', () => {
  it('zeigt Schichten mit Besetzung, Telefonnummern und Check-in, aber keine weiteren Daten', async () => {
    const { bar, kitchen, lead, helper } = await setup()
    const other = await registerUser(ctx.app, { displayName: 'Andere Person', phone: '+49 000 2222222' })
    const shift = await shiftAt(bar.id, -0.5, 1, { capacity: 4 })
    const id = await assign(shift.id, helper.id)
    await assign((await shiftAt(kitchen.id, -0.5, 1)).id, other.id)
    await attendance(lead, id, 'check_in')

    const res = await overview(lead, bar.id)
    expect(res.json()).toMatchObject({
      area: { id: bar.id, name: 'Hauptbar' },
      toleranceMinutes: 10,
      shifts: [{ id: shift.id, capacity: 4, requiredCount: 4 }],
    })
    const [person] = res.json().shifts[0].assignments
    expect(person).toEqual({
      id,
      status: 'confirmed',
      displayName: 'Testhelfer',
      phone: '+49 000 1111111',
      experience: null,
      checkedInAt: expect.any(String),
      checkedOutAt: null,
      checkInFrom: hoursFromNow(-1.5),
      continuingFrom: null,
      qrHash: createHash('sha256')
        .update(await qrOf(helper))
        .digest('hex'),
    })
    expect(Math.abs(Date.parse(res.json().now) - Date.now())).toBeLessThan(5000)
    expect(res.body).not.toContain((await qrOf(helper)).slice(HELPER_QR_PREFIX.length))
    expect(res.body).not.toContain(helper.email)
    expect(res.body).not.toContain('Andere Person')
    expect(res.body).not.toContain('2222222')
  })

  it('zeigt Telefonnummern erst nach der Freigabe und bis 4 Stunden nach der Schicht (LH-NF-04)', async () => {
    const { bar, lead, helper } = await setup()
    await assign((await shiftAt(bar.id, -6, -4.1)).id, helper.id)
    await assign((await shiftAt(bar.id, -4.1, -3.9)).id, helper.id)
    const pending = await assign((await shiftAt(bar.id, 2, 3)).id, helper.id, 'pending_approval')
    const phones = async () =>
      (await overview(lead, bar.id))
        .json()
        .shifts.map((s: { assignments: { phone: string }[] }) => s.assignments[0]?.phone)
    expect(await phones()).toEqual([null, '+49 000 1111111', null])
    await decide(lead, pending, true)
    expect(await phones()).toEqual([null, '+49 000 1111111', '+49 000 1111111'])
  })

  it('lässt Ausgetragene weg und zeigt die Erfahrung nur bis zur Freigabe', async () => {
    const { bar, lead, helper } = await setup()
    const shift = await shiftAt(bar.id, 2, 3)
    const id = await assign(shift.id, helper.id, 'pending_approval')
    const people = async () => (await overview(lead, bar.id)).json().shifts[0].assignments
    expect(await people()).toMatchObject([{ status: 'pending_approval', experience: 'Schon gezapft' }])
    await decide(lead, id, true)
    expect(await people()).toMatchObject([{ status: 'confirmed', experience: null }])
    await request(helper, 'POST', `/assignments/${id}/cancel`)
    expect(await people()).toEqual([])
  })

  it('kennzeichnet, wer noch aus der Schicht davor da ist', async () => {
    const { bar, lead, helper } = await setup()
    const other = await registerUser(ctx.app, { displayName: 'Andere Person' })
    const first = await assign((await shiftAt(bar.id, -2, -0.25)).id, helper.id)
    const middle = await shiftAt(bar.id, -0.25, 1.5)
    await assign(middle.id, helper.id)
    await assign(middle.id, other.id)
    const pending = await assign((await shiftAt(bar.id, 1.5, 2)).id, helper.id, 'pending_approval')
    const last = await assign((await shiftAt(bar.id, 2, 3)).id, helper.id)
    const from = async () =>
      (await overview(lead, bar.id))
        .json()
        .shifts.flatMap((s: { assignments: { continuingFrom: string | null }[] }) =>
          s.assignments.map((a) => a.continuingFrom),
        )
    expect(await from()).toEqual([null, null, null, null, null])
    await attendance(lead, first, 'check_in')
    // Weder für die andere Person noch über eine Schicht hinweg, deren Freigabe aussteht
    expect(await from()).toEqual([null, null, first, null, null])
    await decide(lead, pending, true)
    expect(await from()).toEqual([null, null, first, first, first])
    expect(last).toBeTruthy()
  })

  it('nennt, ab wann der Check-in von Hand geht', async () => {
    const { bar, lead, helper } = await setup()
    const first = await assign((await shiftAt(bar.id, -1, 0.5)).id, helper.id)
    const second = await assign((await shiftAt(bar.id, 0.5, 2)).id, helper.id)
    const times = async () =>
      (await overview(lead, bar.id))
        .json()
        .shifts.map((s: { assignments: { checkInFrom: string }[] }) => s.assignments[0]?.checkInFrom)
    expect(await times()).toEqual([hoursFromNow(-2), hoursFromNow(0.25)])
    // Bis dahin läuft noch die Schicht davor. Ein zu früher Check-in beendete sie.
    await attendance(lead, first, 'check_in')
    expect(code(await attendance(lead, second, 'check_in'))).toBe('too_early')
    expect(await stored(first)).toMatchObject({ checked_out_at: null })
    await attendance(lead, first, 'check_out')
    expect(await times()).toEqual([hoursFromNow(-2), hoursFromNow(-0.5)])
    expect((await attendance(lead, second, 'check_in')).statusCode).toBe(204)
  })

  it('sortiert nach Beginn und Namen und kennt den Personalschlüssel', async () => {
    const { bar, lead } = await setup()
    const later = await shiftAt(bar.id, 3, 4, { capacity: 4, required_count: 2 })
    const sooner = await shiftAt(bar.id, 1, 2)
    for (const displayName of ['Zoe', 'Anna', 'Mia'])
      await assign(later.id, (await registerUser(ctx.app, { displayName })).id)
    const { shifts } = (await overview(lead, bar.id)).json()
    expect(shifts.map((s: { id: number }) => s.id)).toEqual([sooner.id, later.id])
    expect(shifts[1]).toMatchObject({ capacity: 4, requiredCount: 2 })
    expect(shifts[1].assignments.map((a: { displayName: string }) => a.displayName)).toEqual(['Anna', 'Mia', 'Zoe'])
  })
})

describe('Freigabe (LH-F-14)', () => {
  it('bestätigt eine Eintragung und benachrichtigt die Person', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, 24, 26)).id, helper.id, 'pending_approval')
    expect((await decide(lead, id, true)).statusCode).toBe(204)
    const decided = await stored(id)
    expect(decided).toMatchObject({ status: 'confirmed', decided_by: lead.id })
    expect(secondsFrom(decided.decided_at, 0)).toBeLessThan(5)
    await expect
      .poll(() => ctx.db.selectFrom('notification').select(['user_id', 'kind']).execute())
      .toEqual([{ user_id: helper.id, kind: 'assignment_approved' }])
    // Dieselbe Entscheidung noch einmal, etwa weil die Antwort nicht ankam, ändert nichts. Eine andere geht nicht mehr.
    expect((await decide(lead, id, true)).statusCode).toBe(204)
    const again = await decide(lead, id, false)
    expect([again.statusCode, again.json().error.code]).toEqual([409, 'already_decided'])
    expect(await stored(id)).toEqual(decided)
    expect(await notified()).toHaveLength(1)
  })

  it('schickt nach einer späten Freigabe nicht noch eine Erinnerung hinterher', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, 1, 2)).id, helper.id, 'pending_approval')
    const created = { created_at: hoursFromNow(-72) }
    await ctx.db.updateTable('shift_assignment').set(created).where('id', '=', id).execute()
    await decide(lead, id, true)
    expect(await scheduleShiftReminders(ctx.db, 120)).toBe(0)
  })

  it('lehnt ab und macht den Platz wieder frei', async () => {
    const { bar, lead, helper } = await setup()
    const shift = await shiftAt(bar.id, 24, 26, { capacity: 1 })
    const id = await assign(shift.id, helper.id, 'pending_approval')
    expect((await decide(lead, id, false)).statusCode).toBe(204)
    expect(await stored(id)).toMatchObject({
      status: 'cancelled',
      decided_at: expect.any(String),
      cancelled_at: expect.any(String),
      cancelled_by: lead.id,
    })
    const plan = await ctx.app.inject({ method: 'GET', url: '/api/shifts' })
    expect(plan.json().shifts[0]).toMatchObject({ taken: 0, free: 1 })
    await expect
      .poll(() => ctx.db.selectFrom('notification').select('kind').execute())
      .toEqual([{ kind: 'assignment_rejected' }])
  })

  it('lässt sich nach der Schicht nachtragen, nach dem Austragen nicht', async () => {
    const { bar, lead, helper } = await setup()
    const past = await assign((await shiftAt(bar.id, -3, -1)).id, helper.id, 'pending_approval')
    expect((await decide(lead, past, true)).statusCode).toBe(204)
    expect((await attendance(lead, past, 'check_out')).statusCode).toBe(204)
    const cancelled = await assign((await shiftAt(bar.id, 2, 3)).id, helper.id, 'pending_approval')
    await request(helper, 'POST', `/assignments/${cancelled}/cancel`)
    expect((await decide(lead, cancelled, true)).json().error.code).toBe('already_decided')
    expect(await stored(cancelled)).toMatchObject({ status: 'cancelled', cancelled_by: helper.id })
  })

  it('lässt sich bis zum Check-in zurücknehmen', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, 0.5, 1)).id, helper.id, 'pending_approval')
    // Noch nichts entschieden, oder schon zurückgenommen: Es ist, wie es sein soll.
    expect((await decide(lead, id, null)).statusCode).toBe(204)
    await decide(lead, id, true)
    expect((await decide(lead, id, null)).statusCode).toBe(204)
    expect((await decide(lead, id, null)).statusCode).toBe(204)
    expect(await stored(id)).toMatchObject({ status: 'pending_approval', decided_at: null, decided_by: null })
    await decide(lead, id, true)
    await attendance(lead, id, 'check_in')
    expect(code(await decide(lead, id, null))).toBe('newer_entry')
    expect(await stored(id)).toMatchObject({ status: 'confirmed' })
    // Ohne Freigabepflicht gab es keine Entscheidung, die sich zurücknehmen ließe.
    const free = await assign((await shiftAt(bar.id, 2, 3)).id, helper.id)
    expect(code(await decide(lead, free, null))).toBe('already_decided')
    // Eine Ablehnung bleibt: Der Platz kann schon vergeben sein.
    const rejected = await assign((await shiftAt(bar.id, 4, 5)).id, helper.id, 'pending_approval')
    await decide(lead, rejected, false)
    expect(code(await decide(lead, rejected, null))).toBe('already_decided')
    // Ebenso, wenn sich die Person inzwischen ausgetragen hat.
    const left = await assign((await shiftAt(bar.id, 6, 7)).id, helper.id, 'pending_approval')
    await decide(lead, left, true)
    await request(helper, 'POST', `/assignments/${left}/cancel`)
    expect(code(await decide(lead, left, null))).toBe('already_decided')
  })

  it('widerruft eine schon gemeldete Zusage und meldet die nächste wieder', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, 1, 2)).id, helper.id, 'pending_approval')
    const kinds = async () => (await notified()).map((n) => n.kind)
    const deliver = async (count: number) => {
      await expect.poll(kinds).toHaveLength(count)
      await processDueNotifications(notifyDeps(ctx.app))
      return ctx.mailer.sent.map((m) => m.subject.replace(/ \(.*/, ''))
    }
    // Sofort zurückgenommen, bevor etwas rausging: Die Person erfährt von beidem nichts.
    await decide(lead, id, true)
    await decide(lead, id, null)
    expect(await deliver(2)).toEqual([])

    await decide(lead, id, true)
    expect(await deliver(3)).toEqual(['Deine Schicht ist bestätigt'])
    await decide(lead, id, null)
    // Zweimal getippt: trotzdem nur eine Nachricht.
    await decide(lead, id, null)
    expect((await deliver(4)).at(-1)).toBe('Deine Schicht ist doch noch nicht bestätigt')
    await decide(lead, id, true)
    expect(await deliver(5)).toEqual([
      'Deine Schicht ist bestätigt',
      'Deine Schicht ist doch noch nicht bestätigt',
      'Deine Schicht ist bestätigt',
    ])

    // Inzwischen neu entschieden: Der Widerruf ist überholt.
    await decide(lead, id, null)
    await decide(lead, id, false)
    expect((await deliver(7)).slice(3)).toEqual(['Deine Eintragung wurde nicht bestätigt'])
  })

  it('widerruft die gemeldete Zusage auch, wenn eine zweite dazwischen nicht mehr rausging', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, 1, 2)).id, helper.id, 'pending_approval')
    const deliver = async (count: number) => {
      await expect.poll(notified).toHaveLength(count)
      await processDueNotifications(notifyDeps(ctx.app))
      return ctx.mailer.sent.map((m) => m.subject.replace(/ \(.*/, ''))
    }
    await decide(lead, id, true)
    expect(await deliver(1)).toEqual(['Deine Schicht ist bestätigt'])
    // Drei Entscheidungen, bevor die nächste Nachricht rausgeht
    await decide(lead, id, null)
    await expect.poll(notified).toHaveLength(2)
    await decide(lead, id, true)
    await expect.poll(notified).toHaveLength(3)
    await decide(lead, id, null)
    expect(await deliver(4)).toEqual(['Deine Schicht ist bestätigt', 'Deine Schicht ist doch noch nicht bestätigt'])
  })
})

describe('Check-in und Schichtende von Hand', () => {
  it('trägt ein und nimmt zurück', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, -0.5, 1)).id, helper.id)
    expect((await attendance(lead, id, 'check_in')).statusCode).toBe(204)
    expect(await stored(id)).toMatchObject({ checked_in_by: lead.id, checked_out_at: null })
    expect((await attendance(lead, id, 'check_out')).statusCode).toBe(204)
    expect(await stored(id)).toMatchObject({ checked_out_by: lead.id })

    const early = await attendance(lead, id, 'check_in', true)
    expect([early.statusCode, code(early)]).toEqual([409, 'newer_entry'])
    expect((await attendance(lead, id, 'check_out', true)).statusCode).toBe(204)
    // Zweimal getippt: Der Check-in bleibt.
    expect((await attendance(lead, id, 'check_out', true)).statusCode).toBe(204)
    expect(await stored(id)).toMatchObject({ checked_in_by: lead.id, checked_out_at: null })
    expect((await attendance(lead, id, 'check_in', true)).statusCode).toBe(204)
    expect(await stored(id)).toMatchObject({
      checked_in_at: null,
      checked_in_by: null,
      checked_out_at: null,
      checked_out_by: null,
    })
  })

  it('hält fest, wer den Check-in und wer das Schichtende eingetragen hat', async () => {
    const { bar, lead, helper } = await setup()
    const other = await registerUser(ctx.app)
    await makeLead(ctx.db, other.id, bar.id)
    const id = await assign((await shiftAt(bar.id, -0.5, 1)).id, helper.id)
    await attendance(lead, id, 'check_in')
    expect(await stored(id)).toMatchObject({ checked_in_by: lead.id, checked_out_by: null })
    await attendance(other, id, 'check_out')
    expect(await stored(id)).toMatchObject({ checked_in_by: lead.id, checked_out_by: other.id })
  })

  it('nimmt einen Eintrag mit allem zurück, was er an anderen Schichten geändert hat', async () => {
    const { bar, lead, helper } = await setup()
    const first = await assign((await shiftAt(bar.id, -4, -2)).id, helper.id)
    const middle = await assign((await shiftAt(bar.id, -2, -1)).id, helper.id)
    const last = await assign((await shiftAt(bar.id, -1, 0)).id, helper.id)
    const times = async () =>
      (await Promise.all([first, middle, last].map(stored))).map((a) => [a.checked_in_at, a.checked_out_at])
    await scan(lead, helper, bar.id, { ageSeconds: 4 * 3600 })
    const before = await times()
    expect((await scan(lead, helper, bar.id)).json().action).toBe('check_out')
    expect((await times()).flat()).not.toContain(null)
    expect((await attendance(lead, last, 'check_out', true)).statusCode).toBe(204)
    expect(await times()).toEqual(before)
    // Noch einmal tippen ändert nichts, ein neuer Scan trägt wieder alles ein.
    expect((await attendance(lead, last, 'check_out', true)).statusCode).toBe(204)
    expect(await times()).toEqual(before)
    await scan(lead, helper, bar.id)
    expect((await times()).flat()).not.toContain(null)
  })

  it('nimmt beim Wechsel zuerst den späteren Eintrag zurück', async () => {
    const { bar, lead, helper } = await setup()
    const first = await assign((await shiftAt(bar.id, -2, 0)).id, helper.id)
    const second = await assign((await shiftAt(bar.id, 0, 1)).id, helper.id)
    await scan(lead, helper, bar.id, { ageSeconds: 2 * 3600 })
    await scan(lead, helper, bar.id)
    expect(await stored(first)).toMatchObject({ checked_out_at: expect.any(String) })
    expect(code(await attendance(lead, first, 'check_in', true))).toBe('newer_entry')
    await attendance(lead, second, 'check_in', true)
    // Die Person ist damit wieder in der ersten Schicht da.
    expect(await stored(first)).toMatchObject({ checked_in_by: lead.id, checked_out_at: null, checked_out_by: null })
    expect(await stored(second)).toMatchObject({ checked_in_at: null, checked_in_by: null })
    expect((await attendance(lead, first, 'check_in', true)).statusCode).toBe(204)
    expect(await stored(first)).toMatchObject({ checked_in_at: null })
  })

  it('verlangt zuerst das Zurücknehmen eines späteren Eintrags, der dieselben Schichten geändert hat', async () => {
    const { bar, lead, helper } = await setup()
    const first = await assign((await shiftAt(bar.id, -2, 0)).id, helper.id)
    const second = await assign((await shiftAt(bar.id, 0, 1)).id, helper.id)
    await scan(lead, helper, bar.id, { ageSeconds: 2 * 3600 })
    // Der Wechsel ändert beide, das Schichtende danach nur die zweite.
    await scan(lead, helper, bar.id)
    await attendance(lead, second, 'check_out')
    expect(code(await attendance(lead, first, 'check_out', true))).toBe('newer_entry')
    await attendance(lead, second, 'check_out', true)
    expect((await attendance(lead, first, 'check_out', true)).statusCode).toBe(204)
    expect(await stored(first)).toMatchObject({ checked_in_at: expect.any(String), checked_out_at: null })
    expect(await stored(second)).toMatchObject({ checked_in_at: null })
  })

  it('nimmt auch Einträge zurück, die schon gelöscht sind', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, -0.5, 1)).id, helper.id)
    await attendance(lead, id, 'check_in')
    await attendance(lead, id, 'check_out')
    await ctx.db.deleteFrom('scan_event').execute()
    await attendance(lead, id, 'check_out', true)
    expect(await stored(id)).toMatchObject({ checked_in_by: lead.id, checked_out_at: null, checked_out_by: null })
    await attendance(lead, id, 'check_in', true)
    expect(await stored(id)).toMatchObject({ checked_in_at: null, checked_in_by: null })
  })

  it('nimmt das Schichtende zurück, auch wenn danach noch ein früherer Scan ankam', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, -2, 0)).id, helper.id)
    await scan(lead, helper, bar.id, { ageSeconds: 1800 })
    await scan(lead, helper, bar.id)
    await scan(lead, helper, bar.id, { ageSeconds: 7200 })
    expect((await attendance(lead, id, 'check_out', true)).statusCode).toBe(204)
    const row = await stored(id)
    expect(row.checked_out_at).toBeNull()
    // Der frühere Check-in bleibt. Er lässt sich danach als Ganzes zurücknehmen.
    expect(secondsFrom(row.checked_in_at, -2)).toBeLessThan(5)
    expect((await attendance(lead, id, 'check_in', true)).statusCode).toBe(204)
    expect(await stored(id)).toMatchObject({ checked_in_at: null, checked_in_by: null, checked_out_at: null })
  })

  it('stellt die Folgeschicht wieder her, wenn ein nachgereichter Check-in zurückgenommen wird', async () => {
    const { bar, lead, helper } = await setup()
    const first = await assign((await shiftAt(bar.id, -3, -1)).id, helper.id)
    const second = await assign((await shiftAt(bar.id, -1, 1)).id, helper.id)
    await scan(lead, helper, bar.id)
    const before = await stored(second)
    await scan(lead, helper, bar.id, { ageSeconds: 3 * 3600 })
    expect(secondsFrom((await stored(second)).checked_in_at, -1)).toBeLessThan(5)
    // Der Check-in der zweiten hängt jetzt am späteren Eintrag.
    expect(code(await attendance(lead, second, 'check_in', true))).toBe('newer_entry')
    expect((await attendance(lead, first, 'check_out', true)).statusCode).toBe(204)
    expect(await stored(first)).toMatchObject({ checked_in_at: null, checked_out_at: null })
    expect((await stored(second)).checked_in_at).toBe(before.checked_in_at)
  })

  it('nimmt Einträge auch zurück, wenn das Konto der Leitung davor gelöscht ist', async () => {
    const { bar, lead, helper } = await setup()
    const other = await registerUser(ctx.app)
    await makeLead(ctx.db, other.id, bar.id)
    const first = await assign((await shiftAt(bar.id, -2, 0)).id, helper.id)
    const second = await assign((await shiftAt(bar.id, 0, 1)).id, helper.id)
    await scan(lead, helper, bar.id, { ageSeconds: 7200 })
    await attendance(other, first, 'check_out')
    const { checked_out_at } = await stored(first)
    // Ein älterer Scan vom Wechsel kommt später an und zieht das Schichtende vor.
    await scan(lead, helper, bar.id, { ageSeconds: 300 })
    expect(await stored(first)).toMatchObject({ checked_out_by: lead.id })
    await ctx.db.deleteFrom('app_user').where('id', '=', other.id).execute()
    expect((await attendance(lead, second, 'check_in', true)).statusCode).toBe(204)
    expect(await stored(first)).toMatchObject({ checked_in_by: lead.id, checked_out_at, checked_out_by: null })
    expect(await stored(second)).toMatchObject({ checked_in_at: null })
  })

  it('nimmt auch einen verschobenen Check-in zurück, wenn das Konto dazu gelöscht ist', async () => {
    const { bar, lead, helper } = await setup()
    const other = await registerUser(ctx.app)
    await makeLead(ctx.db, other.id, bar.id)
    const first = await assign((await shiftAt(bar.id, -2, -1)).id, helper.id)
    const second = await assign((await shiftAt(bar.id, -1, 1)).id, helper.id)
    await scan(other, helper, bar.id)
    const { checked_in_at } = await stored(second)
    // Der Scan vom Beginn der ersten Schicht kommt später an: Die Person war durchgehend da.
    await scan(lead, helper, bar.id, { ageSeconds: 7200 })
    expect(await stored(second)).toMatchObject({ checked_in_by: lead.id })
    expect((await stored(second)).checked_in_at).not.toBe(checked_in_at)
    await ctx.db.deleteFrom('app_user').where('id', '=', other.id).execute()
    expect((await attendance(lead, first, 'check_out', true)).statusCode).toBe(204)
    expect(await stored(first)).toMatchObject({ checked_in_at: null, checked_out_at: null })
    expect(await stored(second)).toMatchObject({ checked_in_at, checked_in_by: null })
  })

  it('stellt mit dem Check-in auch ein vorgezogenes Schichtende wieder her', async () => {
    const { bar, lead, helper } = await setup()
    const first = await assign((await shiftAt(bar.id, -2, -0.2)).id, helper.id)
    const second = await assign((await shiftAt(bar.id, -0.2, 1)).id, helper.id)
    await scan(lead, helper, bar.id, { ageSeconds: 7200 })
    await attendance(lead, first, 'check_out')
    const { checked_out_at } = await stored(first)
    await attendance(lead, second, 'check_in')
    // Zwei Scans vom Wechsel kommen später an, jeder zieht beide Zeiten weiter vor.
    for (const ageSeconds of [600, 1200]) {
      await scan(lead, helper, bar.id, { ageSeconds })
      expect(secondsFrom((await stored(first)).checked_out_at, -ageSeconds / 3600)).toBeLessThan(5)
      expect((await stored(second)).checked_in_at).toBe((await stored(first)).checked_out_at)
    }
    expect((await attendance(lead, second, 'check_in', true)).statusCode).toBe(204)
    expect(await stored(second)).toMatchObject({ checked_in_at: null })
    expect(await stored(first)).toMatchObject({ checked_out_at })
    expect((await attendance(lead, first, 'check_out', true)).statusCode).toBe(204)
    expect(await stored(first)).toMatchObject({ checked_out_at: null })
    expect((await stored(first)).checked_in_at).not.toBeNull()
  })

  it('bleibt nach einem vorgezogenen Schichtende nicht stecken', async () => {
    const { bar, lead, helper } = await setup()
    const first = await assign((await shiftAt(bar.id, -2, -0.2)).id, helper.id)
    const second = await assign((await shiftAt(bar.id, -0.2, 1)).id, helper.id)
    await scan(lead, helper, bar.id, { ageSeconds: 7200 })
    await attendance(lead, first, 'check_out')
    await attendance(lead, second, 'check_in')
    await scan(lead, helper, bar.id, { ageSeconds: 1200 })
    const { checked_in_at } = await stored(second)
    // Umgekehrte Reihenfolge: Das Schichtende geht zuerst zurück, der frühere Check-in bleibt.
    expect((await attendance(lead, first, 'check_out', true)).statusCode).toBe(204)
    expect(await stored(first)).toMatchObject({ checked_out_at: null })
    expect(await stored(second)).toMatchObject({ checked_in_at })
    expect((await attendance(lead, second, 'check_in', true)).statusCode).toBe(204)
    expect(await stored(second)).toMatchObject({ checked_in_at: null })
    expect(await stored(first)).toMatchObject({ checked_out_at: null })
  })

  it('trägt nach dem Zurücknehmen keinen Check-in wieder ein, den ein nachgereichter Scan verschoben hat', async () => {
    const { bar, lead, helper } = await setup()
    const first = await assign((await shiftAt(bar.id, -2, -1)).id, helper.id)
    const second = await assign((await shiftAt(bar.id, -1, 1)).id, helper.id)
    await scan(lead, helper, bar.id, { ageSeconds: 7000 })
    await attendance(lead, first, 'check_out')
    await scan(lead, helper, bar.id)
    await attendance(lead, first, 'check_out', true)
    // Der Scan vom Beginn kommt später an: Ohne Schichtende dazwischen war die Person durchgehend da.
    await scan(lead, helper, bar.id, { ageSeconds: 7200 })
    expect(secondsFrom((await stored(second)).checked_in_at, -1)).toBeLessThan(5)
    for (const [id, type] of [
      [second, 'check_in'],
      [first, 'check_out'],
      [first, 'check_in'],
    ] as const) {
      expect((await attendance(lead, id, type, true)).statusCode).toBe(204)
    }
    expect(await stored(first)).toMatchObject({ checked_in_at: null, checked_out_at: null })
    expect(await stored(second)).toMatchObject({ checked_in_at: null, checked_out_at: null })
  })

  describe('mit nachgereichten Scans', () => {
    afterEach(() => void vi.useRealTimers())

    type Step = [at: number, action: 'scan', scannedAt: number] | [at: number, action: 'out' | 'undo', shift: number]

    /** Spielt Einträge nach, alle Zeiten in Minuten ab Beginn der ersten Schicht. Ergebnis je Schicht: von–bis */
    async function play(shifts: [from: number, to: number][], steps: Step[]) {
      const { bar, lead, helper } = await setup()
      const start = Date.now()
      const minutes = (value: string | null) => (value ? Math.round((Date.parse(value) - start) / 60_000) : null)
      const ids: string[] = []
      for (const [from, to] of shifts) ids.push(await assign((await shiftAt(bar.id, from / 60, to / 60)).id, helper.id))
      vi.useFakeTimers({ toFake: ['Date'] })
      const codes: number[] = []
      for (const [at, action, value] of steps) {
        vi.setSystemTime(start + at * 60_000)
        if (action === 'scan') {
          codes.push((await scan(lead, helper, bar.id, { ageSeconds: (at - value) * 60 })).statusCode)
          continue
        }
        const id = ids[value] ?? ''
        const type = action === 'undo' && !(await stored(id)).checked_out_at ? 'check_in' : 'check_out'
        codes.push((await attendance(lead, id, type, action === 'undo')).statusCode)
      }
      const rows = await Promise.all(ids.map(stored))
      return { codes, times: rows.map((r) => [minutes(r.checked_in_at), minutes(r.checked_out_at)]) }
    }

    it('zählt nach dem Zurücknehmen der dritten Schicht keine Zeit doppelt', async () => {
      const { codes, times } = await play(
        [
          [0, 60],
          [60, 120],
          [120, 180],
        ],
        [
          [0, 'scan', 0],
          [62, 'out', 0],
          [63, 'scan', 63],
          [125, 'out', 1],
          [140, 'scan', 140],
          [141, 'undo', 1],
          // Verbessert den Check-in der zweiten Schicht und schiebt den der dritten auf deren Beginn.
          [142, 'scan', 50],
          [143, 'undo', 2],
        ],
      )
      expect(codes).toEqual([200, 204, 200, 204, 200, 204, 200, 204])
      expect(times).toEqual([
        [0, 50],
        [50, 120],
        [null, null],
      ])
    })

    it('trägt ein zurückgenommenes Schichtende nicht wieder ein', async () => {
      const { codes, times } = await play(
        [
          [0, 120],
          [120, 180],
        ],
        [
          [0, 'scan', 0],
          [108, 'out', 0],
          [112, 'scan', 112],
          [113, 'undo', 0],
          // Zwei Scans kommen später an. Der erste setzt das Ende auf 112, der zweite zieht es auf 107 vor.
          [114, 'scan', -5],
          [115, 'scan', 107],
          [116, 'undo', 0],
          [117, 'undo', 1],
        ],
      )
      expect(codes).toEqual([200, 204, 200, 204, 200, 200, 204, 204])
      expect(times).toEqual([
        [-5, null],
        [null, null],
      ])
    })

    it('lässt kein Schichtende ohne Check-in stehen', async () => {
      const { codes, times } = await play(
        [
          [0, 60],
          [60, 120],
          [120, 180],
        ],
        [
          [0, 'scan', 0],
          [80, 'scan', 80],
          [118, 'out', 1],
          [130, 'scan', 130],
          [131, 'undo', 1],
          // Verbessert den Check-in der dritten Schicht und trägt damit das Ende der zweiten ein.
          [132, 'scan', 119],
          // Das Ende der ersten kam mit dem Check-in der zweiten, der zuerst sein Ende verlieren muss.
          [133, 'undo', 0],
          [134, 'undo', 1],
          [135, 'undo', 0],
        ],
      )
      expect(codes).toEqual([200, 200, 204, 200, 204, 200, 409, 204, 204])
      expect(times).toEqual([
        [0, null],
        [null, null],
        [119, null],
      ])
    })
  })

  it('behält beim zweiten Eintragen die erste Zeit', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, -0.5, 1)).id, helper.id)
    await attendance(lead, id, 'check_in')
    const first = await stored(id)
    expect((await attendance(lead, id, 'check_in')).statusCode).toBe(204)
    expect((await stored(id)).checked_in_at).toBe(first.checked_in_at)
  })

  it('geht frühestens eine Stunde vor Beginn und nur mit Freigabe', async () => {
    const { bar, lead, helper } = await setup()
    const early = await attendance(lead, await assign((await shiftAt(bar.id, 1.1, 2)).id, helper.id), 'check_in')
    expect([early.statusCode, early.json().error.code]).toEqual([409, 'too_early'])
    const soon = await assign((await shiftAt(bar.id, 0.2, 0.5)).id, helper.id)
    expect((await attendance(lead, soon, 'check_in')).statusCode).toBe(204)
    expect((await attendance(lead, soon, 'check_out')).json().error.code).toBe('too_early')
    const pending = await assign((await shiftAt(bar.id, 0.5, 1)).id, helper.id, 'pending_approval')
    expect((await attendance(lead, pending, 'check_in')).json().error.code).toBe('assignment_not_approved')
  })

  it('trägt eine ganze Schicht mit den geplanten Zeiten nach', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, -30, -28)).id, helper.id)
    await attendance(lead, id, 'check_out')
    expect(await stored(id)).toMatchObject({
      checked_in_at: hoursFromNow(-30),
      checked_in_by: lead.id,
      checked_out_at: hoursFromNow(-28),
      checked_out_by: lead.id,
    })
  })

  it('sperrt das Austragen, solange der Check-in gilt', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, 0.5, 1)).id, helper.id)
    const cancel = () => request(helper, 'POST', `/assignments/${id}/cancel`)
    await attendance(lead, id, 'check_in')
    expect((await cancel()).statusCode).toBe(409)
    await attendance(lead, id, 'check_in', true)
    expect((await cancel()).statusCode).toBe(204)
  })
})

describe('Scan (LH-F-30, LH-F-40)', () => {
  it('checkt ein, ändert beim zweiten Scan nichts und trägt am Ende das Schichtende ein', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, -2, 0)).id, helper.id)
    const first = await scan(lead, helper, bar.id, { ageSeconds: 2 * 3600 })
    expect(first.statusCode).toBe(200)
    const { checkedInAt } = first.json().assignment
    expect(secondsFrom(checkedInAt, -2)).toBeLessThan(5)
    const assignment = {
      id,
      displayName: 'Testhelfer',
      title: null,
      startsAt: hoursFromNow(-2),
      endsAt: hoursFromNow(0),
      checkedInAt,
      checkedOutAt: null,
    }
    expect(first.json()).toEqual({ action: 'check_in', assignment })
    expect(await stored(id)).toMatchObject({ checked_in_at: checkedInAt, checked_in_by: lead.id, checked_out_at: null })
    expect((await scan(lead, helper, bar.id, { ageSeconds: 3600 })).json()).toEqual({ action: null, assignment })

    const last = (await scan(lead, helper, bar.id)).json()
    expect(last).toEqual({
      action: 'check_out',
      assignment: { ...assignment, checkedOutAt: expect.any(String) },
    })
    expect(await stored(id)).toMatchObject({
      checked_out_at: last.assignment.checkedOutAt,
      checked_out_by: lead.id,
    })
  })

  it('zählt einen erneut gesendeten Scan nur einmal, auch nach dem Zurücknehmen', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, -0.5, 1)).id, helper.id)
    const clientId = randomUUID()
    expect((await scan(lead, helper, bar.id, { clientId })).json().action).toBe('check_in')
    expect((await scan(lead, helper, bar.id, { clientId })).json().action).toBe('check_in')
    await attendance(lead, id, 'check_in', true)
    const again = (await scan(lead, helper, bar.id, { clientId })).json()
    expect(again).toMatchObject({ action: null, assignment: { id, checkedInAt: null } })
    expect((await stored(id)).checked_in_at).toBeNull()
    // Ein neuer Scan zählt wieder.
    await scan(lead, helper, bar.id)
    expect((await stored(id)).checked_in_at).not.toBeNull()
  })

  it('bearbeitet gleichzeitige Scans derselben Person nacheinander', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, -0.5, 1)).id, helper.id)
    const next = await assign((await shiftAt(bar.id, 1, 2)).id, helper.id)
    const clientId = randomUUID()
    const results = await Promise.all([
      scan(lead, helper, bar.id, { clientId }),
      scan(lead, helper, bar.id, { clientId }),
      // Eine Minute älter: Dieser Scan zählt, egal in welcher Reihenfolge der Server die drei bearbeitet.
      scan(lead, helper, bar.id, { ageSeconds: 60 }),
    ])
    expect(results.map((r) => r.statusCode)).toEqual([200, 200, 200])
    const [a, b, c] = results.map((r) => r.json())
    expect(c.action).toBe('check_in')
    // Auf den doppelt gesendeten antwortet der Server beide Male gleich.
    expect(a.action).toBe(b.action)
    expect(secondsFrom((await stored(id)).checked_in_at, -1 / 60)).toBeLessThan(5)
    expect(await stored(next)).toMatchObject({ checked_in_at: null })
  })

  it('zählt nur für das Konto, das gescannt hat', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, -0.5, 1)).id, helper.id)
    const other = await registerUser(ctx.app)
    await makeLead(ctx.db, other.id, bar.id)
    const res = await scan(other, helper, bar.id, { accountId: lead.id })
    expect([res.statusCode, res.json().error.code]).toEqual([401, 'unauthorized'])
    expect((await stored(id)).checked_in_at).toBeNull()
  })

  it('nimmt Scans an, die höchstens einen Tag alt sind', async () => {
    const { bar, lead, helper } = await setup()
    await assign((await shiftAt(bar.id, -24, -22)).id, helper.id)
    expect((await scan(lead, helper, bar.id, { ageSeconds: 86_401 })).statusCode).toBe(400)
    expect((await scan(lead, helper, bar.id, { ageSeconds: 86_400 })).statusCode).toBe(200)
  })

  it('trägt mit einem Scan am Ende auch die Schicht davor ein', async () => {
    const { bar, lead, helper } = await setup()
    const first = await assign((await shiftAt(bar.id, -4, -2)).id, helper.id)
    const second = await assign((await shiftAt(bar.id, -2, 0)).id, helper.id)
    await scan(lead, helper, bar.id, { ageSeconds: 4 * 3600 })
    expect((await scan(lead, helper, bar.id)).json()).toMatchObject({
      action: 'check_out',
      assignment: { id: second, checkedInAt: hoursFromNow(-2) },
    })
    expect(await stored(first)).toMatchObject({ checked_out_at: hoursFromNow(-2), checked_out_by: lead.id })
    expect(await stored(second)).toMatchObject({ checked_in_at: hoursFromNow(-2), checked_in_by: lead.id })
    expect(secondsFrom((await stored(second)).checked_out_at, 0)).toBeLessThan(5)
  })

  it('erklärt, warum ein Scan nicht passt', async () => {
    const { bar, kitchen, lead, helper } = await setup()
    const error = async (values?: Partial<ScanInput>) => {
      const res = await scan(lead, helper, bar.id, values)
      return { status: res.statusCode, ...res.json().error }
    }
    const token = (await qrOf(helper)).slice(HELPER_QR_PREFIX.length)
    // Unbekannt, ohne Präfix, mit einem Zeichen, das PostgreSQL nicht speichern kann, und mit Zusatz
    for (const qrPayload of [`${HELPER_QR_PREFIX}${'x'.repeat(24)}`, token, 'ROA1:\0', `${HELPER_QR_PREFIX}${token}\n`])
      expect(await error({ qrPayload })).toMatchObject({ status: 404, code: 'qr_unknown' })

    const displayName = 'Testhelfer'
    expect(await error()).toEqual({
      status: 404,
      code: 'no_matching_assignment',
      details: { displayName, next: null },
    })
    await assign((await shiftAt(kitchen.id, 0.5, 1)).id, helper.id)
    const next = { areaName: 'Küche', startsAt: hoursFromNow(0.5), endsAt: hoursFromNow(1) }
    expect(await error()).toMatchObject({ code: 'no_matching_assignment', details: { displayName, next } })

    const missed = await assign((await shiftAt(bar.id, -2, 0)).id, helper.id)
    expect(await error()).toEqual({
      status: 409,
      code: 'not_checked_in',
      details: { displayName, assignmentId: missed, startsAt: hoursFromNow(-2), endsAt: hoursFromNow(0) },
    })
    const pending = await assign((await shiftAt(bar.id, 0.1, 1)).id, helper.id, 'pending_approval')
    expect(await error()).toEqual({
      status: 409,
      code: 'assignment_not_approved',
      details: { displayName, assignmentId: pending, startsAt: hoursFromNow(0.1), endsAt: hoursFromNow(1) },
    })
  })

  it('verweist auf die nächste bestätigte Schicht', async () => {
    const { festival, bar, kitchen, lead, helper } = await setup()
    const old = await createArea(ctx.db, (await createFestival(ctx.db, { year: 2020, is_active: false })).id)
    await assign((await shiftAt(old.id, 1, 2)).id, helper.id)
    await assign((await shiftAt(kitchen.id, -3, -1)).id, helper.id)
    await assign((await shiftAt(kitchen.id, 2, 3)).id, helper.id, 'pending_approval')
    await assign((await shiftAt(kitchen.id, 9, 10)).id, helper.id)
    const gate = await createArea(ctx.db, festival.id, 'Einlass')
    await assign((await shiftAt(gate.id, 5, 6)).id, helper.id)
    const { details } = (await scan(lead, helper, bar.id)).json().error
    expect(details.next).toEqual({ areaName: 'Einlass', startsAt: hoursFromNow(5), endsAt: hoursFromNow(6) })
  })

  it('trägt das Ende ein, auch wenn die Freigabe für die nächste Schicht aussteht', async () => {
    const { bar, lead, helper } = await setup()
    const first = await assign((await shiftAt(bar.id, -2, 0)).id, helper.id)
    const pending = await assign((await shiftAt(bar.id, 0, 1)).id, helper.id, 'pending_approval')
    await scan(lead, helper, bar.id, { ageSeconds: 2 * 3600 })
    expect((await scan(lead, helper, bar.id)).json()).toMatchObject({ action: 'check_out', assignment: { id: first } })
    // Danach gibt es für die erste nichts mehr einzutragen. Der Hinweis auf die Freigabe hilft weiter.
    const again = await scan(lead, helper, bar.id)
    expect(again.json().error).toMatchObject({
      code: 'assignment_not_approved',
      details: { assignmentId: pending },
    })
  })

  it('weist eine Bereichsnummer zurück, die für die Datenbank zu groß ist', async () => {
    const { lead, helper } = await setup()
    expect((await scan(lead, helper, 2 ** 31)).statusCode).toBe(400)
  })

  it('checkt für keine spätere Schicht ein, solange die Freigabe für die laufende fehlt', async () => {
    const { bar, lead, helper } = await setup()
    const running = await assign((await shiftAt(bar.id, -1, 0.9)).id, helper.id, 'pending_approval')
    const next = await assign((await shiftAt(bar.id, 0.9, 2)).id, helper.id)
    expect((await scan(lead, helper, bar.id)).json().error).toMatchObject({
      code: 'assignment_not_approved',
      details: { assignmentId: running },
    })
    expect(await stored(next)).toMatchObject({ checked_in_at: null })
    await decide(lead, running, true)
    expect((await scan(lead, helper, bar.id)).json()).toMatchObject({ action: 'check_in', assignment: { id: running } })
  })

  it('schreibt am Ende keine Schicht gut, deren Freigabe aussteht', async () => {
    const { bar, lead, helper } = await setup()
    const first = await assign((await shiftAt(bar.id, -4, -2)).id, helper.id)
    const pending = await assign((await shiftAt(bar.id, -2, -1)).id, helper.id, 'pending_approval')
    const last = await assign((await shiftAt(bar.id, -1, 0)).id, helper.id)
    await scan(lead, helper, bar.id, { ageSeconds: 4 * 3600 })
    expect((await scan(lead, helper, bar.id)).json().error).toMatchObject({
      code: 'not_checked_in',
      details: { assignmentId: last },
    })
    expect(await stored(first)).toMatchObject({ checked_out_at: null })
    expect(await stored(pending)).toMatchObject({ checked_in_at: null, checked_out_at: null })
  })

  it('zählt einen erneut gesendeten Scan auch nach dem Austragen nicht für eine andere Schicht', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, 0.5, 1)).id, helper.id)
    const clientId = randomUUID()
    await scan(lead, helper, bar.id, { clientId })
    await attendance(lead, id, 'check_in', true)
    await request(helper, 'POST', `/assignments/${id}/cancel`)
    const other = await assign((await shiftAt(bar.id, 0.5, 1)).id, helper.id)
    const again = await scan(lead, helper, bar.id, { clientId })
    expect([again.statusCode, code(again)]).toEqual([404, 'no_matching_assignment'])
    expect((await stored(other)).checked_in_at).toBeNull()
  })

  it('checkt niemanden ein, der sich gerade austrägt', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, 0.5, 1)).id, helper.id)
    let pending: ReturnType<typeof scan> | undefined
    await ctx.db.transaction().execute(async (trx) => {
      await trx.updateTable('shift_assignment').set({ status: 'cancelled' }).where('id', '=', id).execute()
      pending = scan(lead, helper, bar.id)
      await waitForLocks(ctx.db)
    })
    expect((await pending)?.json().error.code).toBe('no_matching_assignment')
    expect((await stored(id)).checked_in_at).toBeNull()
  })

  it('löscht verarbeitete Scans nach 7 Tagen, die Zeiten bleiben', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, -0.5, 1)).id, helper.id)
    await scan(lead, helper, bar.id)
    const events = () => ctx.db.selectFrom('scan_event').select('client_id').execute()
    const age = (days: number) =>
      ctx.db
        .updateTable('scan_event')
        .set({ received_at: hoursFromNow(-24 * days) })
        .execute()
    await age(6.9)
    await deleteOldScans(ctx.db)
    expect(await events()).toHaveLength(1)
    await age(7.1)
    await deleteOldScans(ctx.db)
    expect(await events()).toHaveLength(0)
    expect((await stored(id)).checked_in_at).not.toBeNull()
  })
})
