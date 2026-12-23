import { createHash, randomUUID } from 'node:crypto'
import { HELPER_QR_PREFIX, type ScanInput } from '@roa/shared'
import { describe, expect, it } from 'vitest'
import { deleteOldScans } from '../src/modules/lead/queries.js'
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
const decide = (who: Person, id: string, approve: boolean) =>
  request(who, 'POST', `/lead/assignments/${id}/decision`, { approve })

async function qrOf(who: Person): Promise<string> {
  return (await request(who, 'GET', '/me/qr')).json().payload
}
async function scan(lead: Person, helper: Person, areaId: number, values: Partial<ScanInput> = {}) {
  const qrPayload = await qrOf(helper)
  const payload = { clientId: randomUUID(), accountId: lead.id, qrPayload, areaId, ageSeconds: 0 }
  return request(lead, 'POST', '/lead/scan', { ...payload, ...values })
}
const stored = (id: string) =>
  ctx.db.selectFrom('shift_assignment').selectAll().where('id', '=', id).executeTakeFirstOrThrow()

/** Abstand eines gespeicherten Zeitpunkts zu einer Zeit in Stunden ab jetzt, in Sekunden */
const secondsFrom = (value: string | null, hours: number) =>
  Math.abs(Date.parse(value ?? '') - Date.parse(hoursFromNow(hours))) / 1000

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
      earlyMinutes: 60,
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
      continuing: false,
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
    const first = await assign((await shiftAt(bar.id, -2, -0.25)).id, helper.id)
    await assign((await shiftAt(bar.id, -0.25, 1.5)).id, helper.id)
    const second = async () => (await overview(lead, bar.id)).json().shifts[1].assignments[0].continuing
    expect(await second()).toBe(false)
    await attendance(lead, first, 'check_in')
    expect(await second()).toBe(true)
  })
})

describe('Freigabe (LH-F-14)', () => {
  it('bestätigt eine Eintragung und benachrichtigt die Person', async () => {
    const { bar, lead, helper } = await setup()
    const id = await assign((await shiftAt(bar.id, 24, 26)).id, helper.id, 'pending_approval')
    expect((await decide(lead, id, true)).statusCode).toBe(204)
    expect(await stored(id)).toMatchObject({ status: 'confirmed', decided_by: lead.id })
    await expect
      .poll(() => ctx.db.selectFrom('notification').select(['user_id', 'kind']).execute())
      .toEqual([{ user_id: helper.id, kind: 'assignment_approved' }])
    // Ein zweites Mal, etwa durch eine zweite Bereichsleitung, geht es nicht.
    const again = await decide(lead, id, false)
    expect([again.statusCode, again.json().error.code]).toEqual([409, 'already_decided'])
    expect(await stored(id)).toMatchObject({ status: 'confirmed' })
  })

  it('lehnt ab und macht den Platz wieder frei', async () => {
    const { bar, lead, helper } = await setup()
    const shift = await shiftAt(bar.id, 24, 26, { capacity: 1 })
    const id = await assign(shift.id, helper.id, 'pending_approval')
    expect((await decide(lead, id, false)).statusCode).toBe(204)
    expect(await stored(id)).toMatchObject({ status: 'cancelled', cancelled_by: lead.id })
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
    expect(early.json().error).toMatchObject({ code: 'conflict', details: { reason: 'checked_out' } })
    expect((await attendance(lead, id, 'check_out', true)).statusCode).toBe(204)
    expect((await attendance(lead, id, 'check_in', true)).statusCode).toBe(204)
    expect(await stored(id)).toMatchObject({
      checked_in_at: null,
      checked_in_by: null,
      checked_out_at: null,
      checked_out_by: null,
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
    await scan(lead, helper, bar.id, { clientId })
    expect((await stored(id)).checked_in_at).toBeNull()
    // Ein neuer Scan zählt wieder.
    await scan(lead, helper, bar.id)
    expect((await stored(id)).checked_in_at).not.toBeNull()
  })

  it('bearbeitet gleichzeitige Scans derselben Person nacheinander', async () => {
    const { bar, lead, helper } = await setup()
    await assign((await shiftAt(bar.id, -0.5, 1)).id, helper.id)
    await assign((await shiftAt(bar.id, 1, 2)).id, helper.id)
    const clientId = randomUUID()
    const results = await Promise.all([
      scan(lead, helper, bar.id, { clientId }),
      scan(lead, helper, bar.id, { clientId }),
      scan(lead, helper, bar.id),
    ])
    expect(results.map((r) => r.statusCode)).toEqual([200, 200, 200])
    // Genau ein Scan trägt ein. War es der doppelt gesendete, melden beide Antworten darauf dasselbe.
    const [a, b, c] = results.map((r) => r.json().action)
    expect(a).toBe(b)
    expect([a, c].toSorted()).toEqual(['check_in', null])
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
    expect(await error({ qrPayload: `${HELPER_QR_PREFIX}gibtesnicht` })).toMatchObject({
      status: 404,
      code: 'qr_unknown',
    })
    // Ohne das Präfix ist es kein Helfer-Code, auch wenn das Token stimmt.
    const token = (await qrOf(helper)).slice(HELPER_QR_PREFIX.length)
    expect(await error({ qrPayload: token })).toMatchObject({ code: 'qr_unknown' })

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
      details: { displayName, assignmentId: missed },
    })
    const pending = await assign((await shiftAt(bar.id, 0.1, 1)).id, helper.id, 'pending_approval')
    expect(await error()).toEqual({
      status: 409,
      code: 'assignment_not_approved',
      details: { displayName, assignmentId: pending },
    })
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
