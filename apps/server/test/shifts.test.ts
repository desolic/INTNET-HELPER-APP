import { describe, expect, it } from 'vitest'
import { createArea, createFestival, createShift, hoursFromNow, registerUser, useTestApp } from './helpers.js'

const ctx = useTestApp()

async function setup(capacity = 2) {
  const festival = await createFestival(ctx.db)
  const area = await createArea(ctx.db, festival.id)
  const shift = await createShift(ctx.db, area.id, { capacity })
  return { festival, area, shift }
}

const signup = (shiftId: number, cookie: string) =>
  ctx.app.inject({ method: 'POST', url: `/api/shifts/${shiftId}/signup`, headers: { cookie } })

describe('Schichtdauer (LH-F-17)', () => {
  it('erlaubt höchstens 2 Stunden je Schicht auch direkt in der Datenbank', async () => {
    const { area } = await setup()
    await expect(
      createShift(ctx.db, area.id, { starts_at: hoursFromNow(24), ends_at: hoursFromNow(26) }),
    ).resolves.toBeTruthy()
    await expect(
      createShift(ctx.db, area.id, { starts_at: hoursFromNow(24), ends_at: hoursFromNow(26.5) }),
    ).rejects.toThrow(/shift_max_duration/)
  })
})

describe('Schichtplan', () => {
  it('zeigt öffentlich freie Plätze ohne Namen und angemeldet den eigenen Stand', async () => {
    const { shift } = await setup(3)
    const u = await registerUser(ctx.app)
    await signup(shift.id, u.cookie)

    const anon = await ctx.app.inject({ method: 'GET', url: '/api/shifts' })
    expect(anon.statusCode).toBe(200)
    expect(anon.json().shifts[0]).toMatchObject({ id: shift.id, taken: 1, free: 2, myStatus: null })
    expect(anon.body).not.toContain(u.email)

    const mine = await ctx.app.inject({ method: 'GET', url: '/api/shifts', headers: { cookie: u.cookie } })
    expect(mine.json().shifts[0]).toMatchObject({ myStatus: 'confirmed', requiredCount: 3 })
  })
})

describe('Eintragen', () => {
  it('trägt ein und zeigt die Schicht unter „Meine Schichten“', async () => {
    const { shift } = await setup()
    const u = await registerUser(ctx.app)
    const res = await signup(shift.id, u.cookie)
    expect(res.statusCode).toBe(201)
    expect(res.json().assignment.status).toBe('confirmed')
    const mine = await ctx.app.inject({ method: 'GET', url: '/api/me/shifts', headers: { cookie: u.cookie } })
    expect(mine.json().assignments).toHaveLength(1)
    expect(mine.json().assignments[0].shift.id).toBe(shift.id)
  })

  it('verhindert doppeltes Eintragen und volle Schichten', async () => {
    const { shift } = await setup(1)
    const a = await registerUser(ctx.app)
    const b = await registerUser(ctx.app)
    expect((await signup(shift.id, a.cookie)).statusCode).toBe(201)
    const again = await signup(shift.id, a.cookie)
    expect(again.json().error.code).toBe('already_signed_up')
    const full = await signup(shift.id, b.cookie)
    expect(full.statusCode).toBe(409)
    expect(full.json().error.code).toBe('shift_full')
  })

  it('vergibt bei gleichzeitigem Ansturm nie mehr Plätze als vorhanden (LH-NF-03)', async () => {
    const { shift } = await setup(3)
    const users = await Promise.all(Array.from({ length: 12 }, () => registerUser(ctx.app)))
    const results = await Promise.all(users.map((u) => signup(shift.id, u.cookie)))
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(3)
    expect(results.filter((r) => r.statusCode === 409)).toHaveLength(9)
    const { count } = await ctx.db
      .selectFrom('shift_assignment')
      .select((eb) => eb.fn.countAll<number>().as('count'))
      .where('shift_id', '=', shift.id)
      .where('status', '<>', 'cancelled')
      .executeTakeFirstOrThrow()
    expect(count).toBe(3)
  })

  it('verhindert überlappende Schichten, auch bei gleichzeitigen Anfragen', async () => {
    const { area } = await setup()
    const s1 = await createShift(ctx.db, area.id, { starts_at: hoursFromNow(24), ends_at: hoursFromNow(26) })
    const s2 = await createShift(ctx.db, area.id, { starts_at: hoursFromNow(25), ends_at: hoursFromNow(27) })
    const s3 = await createShift(ctx.db, area.id, { starts_at: hoursFromNow(26), ends_at: hoursFromNow(28) })
    const u = await registerUser(ctx.app)
    const [r1, r2] = await Promise.all([signup(s1.id, u.cookie), signup(s2.id, u.cookie)])
    expect([r1.statusCode, r2.statusCode].sort()).toEqual([201, 409])
    const loser = r1.statusCode === 409 ? r1 : r2
    expect(loser.json().error.code).toBe('shift_overlap')
    // Direkt anschließende Schicht ist erlaubt, wenn s1 gewonnen hat; sonst überlappt s3 mit s2.
    const r3 = await signup(s3.id, u.cookie)
    expect(r3.statusCode).toBe(r1.statusCode === 201 ? 201 : 409)
  })

  it('berücksichtigt das Mindestalter vorsichtig nach Geburtsjahr (LH-F-15)', async () => {
    const { festival, area } = await setup()
    const shift = await createShift(ctx.db, area.id, { min_age: 18 })
    // Im Festivaljahr 18 geworden, aber vielleicht erst nach dem Festival: gilt als 17.
    const young = await registerUser(ctx.app, { birthYear: festival.year - 18 })
    const old = await registerUser(ctx.app, { birthYear: festival.year - 19 })
    const r1 = await signup(shift.id, young.cookie)
    expect(r1.json().error).toMatchObject({ code: 'shift_too_young', details: { minAge: 18 } })
    expect((await signup(shift.id, old.cookie)).statusCode).toBe(201)
  })

  it('übernimmt das Mindestalter des Bereichs, wenn die Schicht keines hat', async () => {
    const festival = await createFestival(ctx.db)
    const area = await createArea(ctx.db, festival.id, 'Bar', 16)
    const shift = await createShift(ctx.db, area.id)
    const kid = await registerUser(ctx.app, { birthYear: festival.year - 16 })
    expect((await signup(shift.id, kid.cookie)).json().error.code).toBe('shift_too_young')
  })

  it('setzt Schichten mit Freigabe auf „wartet auf Freigabe“ (LH-F-14)', async () => {
    const { area } = await setup()
    const shift = await createShift(ctx.db, area.id, { requires_approval: true })
    const u = await registerUser(ctx.app)
    const res = await signup(shift.id, u.cookie)
    expect(res.json().assignment.status).toBe('pending_approval')
  })

  it('lehnt Eintragungen vor dem Anmeldestart und in begonnene Schichten ab', async () => {
    const festival = await createFestival(ctx.db, { signup_opens_at: hoursFromNow(48) })
    const area = await createArea(ctx.db, festival.id)
    const shift = await createShift(ctx.db, area.id)
    const u = await registerUser(ctx.app)
    expect((await signup(shift.id, u.cookie)).json().error.code).toBe('signup_closed')

    await ctx.db.updateTable('festival').set({ signup_opens_at: null }).execute()
    const past = await createShift(ctx.db, area.id, { starts_at: hoursFromNow(-1), ends_at: hoursFromNow(1) })
    expect((await signup(past.id, u.cookie)).json().error.code).toBe('shift_in_past')
  })

  it('lehnt Schichten anderer Festivaljahre ab', async () => {
    await setup()
    const old = await createFestival(ctx.db, { year: 2001, is_active: false })
    const oldArea = await createArea(ctx.db, old.id)
    const oldShift = await createShift(ctx.db, oldArea.id)
    const u = await registerUser(ctx.app)
    expect((await signup(oldShift.id, u.cookie)).statusCode).toBe(404)
  })
})

describe('Austragen', () => {
  it('trägt aus und gibt den Platz wieder frei (LH-F-12)', async () => {
    const { shift } = await setup(1)
    const a = await registerUser(ctx.app)
    const b = await registerUser(ctx.app)
    const res = await signup(shift.id, a.cookie)
    const id = res.json().assignment.id
    const cancel = await ctx.app.inject({
      method: 'POST',
      url: `/api/assignments/${id}/cancel`,
      headers: { cookie: a.cookie },
    })
    expect(cancel.statusCode).toBe(204)
    expect((await signup(shift.id, b.cookie)).statusCode).toBe(201)
    // Wieder eintragen ist nach dem Austragen möglich, wenn Platz ist.
    const mine = await ctx.app.inject({ method: 'GET', url: '/api/me/shifts', headers: { cookie: a.cookie } })
    expect(mine.json().assignments).toHaveLength(0)
  })

  it('erlaubt nur das Austragen eigener Einteilungen', async () => {
    const { shift } = await setup()
    const a = await registerUser(ctx.app)
    const b = await registerUser(ctx.app)
    const id = (await signup(shift.id, a.cookie)).json().assignment.id
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/assignments/${id}/cancel`,
      headers: { cookie: b.cookie },
    })
    expect(res.statusCode).toBe(404)
  })

  it('erlaubt kein Austragen nach dem Check-in', async () => {
    const { shift } = await setup()
    const a = await registerUser(ctx.app)
    const id = (await signup(shift.id, a.cookie)).json().assignment.id
    await ctx.db.updateTable('shift_assignment').set({ checked_in_at: new Date().toISOString() }).execute()
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/assignments/${id}/cancel`,
      headers: { cookie: a.cookie },
    })
    expect(res.statusCode).toBe(409)
  })
})
