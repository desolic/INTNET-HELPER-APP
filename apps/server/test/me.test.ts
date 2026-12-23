import { describe, expect, it } from 'vitest'
import {
  createArea,
  createFestival,
  createShift,
  hoursFromNow,
  registerUser,
  resetToken,
  useTestApp,
} from './helpers.js'
import { addDevice } from './push-fake.js'

const ctx = useTestApp()

describe('Profil', () => {
  it('ändert die eigenen Daten', async () => {
    const u = await registerUser(ctx.app)
    const res = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/me',
      headers: { cookie: u.cookie },
      payload: { displayName: 'Neuer Name', tshirtSize: 'XL', experience: '' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().user).toMatchObject({ displayName: 'Neuer Name', tshirtSize: 'XL', experience: null })
  })

  it('verlangt eine Anmeldung', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/me' })
    expect(res.statusCode).toBe(401)
    expect(res.json().error.code).toBe('unauthorized')
  })

  it('löscht das Konto samt Einteilungen nur mit Passwort', async () => {
    const festival = await createFestival(ctx.db)
    const area = await createArea(ctx.db, festival.id)
    const shift = await createShift(ctx.db, area.id)
    const u = await registerUser(ctx.app)
    await ctx.app.inject({ method: 'POST', url: `/api/shifts/${shift.id}/signup`, headers: { cookie: u.cookie } })

    const wrong = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/me',
      headers: { cookie: u.cookie },
      payload: { password: 'falsch-falsch' },
    })
    expect(wrong.statusCode).toBe(401)

    const res = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/me',
      headers: { cookie: u.cookie },
      payload: { password: u.body.password },
    })
    expect(res.statusCode).toBe(204)
    const users = await ctx.db.selectFrom('app_user').select('id').execute()
    const assignments = await ctx.db.selectFrom('shift_assignment').select('id').execute()
    expect(users).toHaveLength(0)
    expect(assignments).toHaveLength(0)
  })

  it('ändert das Passwort und meldet andere Geräte ab', async () => {
    const u = await registerUser(ctx.app)
    const second = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: u.email, password: u.body.password },
    })
    const otherCookie = `roa_session=${second.cookies.find((c) => c.name === 'roa_session')?.value}`
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/me/password',
      headers: { cookie: u.cookie },
      payload: { currentPassword: u.body.password, newPassword: 'anderes-passwort-2' },
    })
    expect(res.statusCode).toBe(204)
    const stillIn = await ctx.app.inject({ method: 'GET', url: '/api/me', headers: { cookie: u.cookie } })
    expect(stillIn.statusCode).toBe(200)
    const other = await ctx.app.inject({ method: 'GET', url: '/api/me', headers: { cookie: otherCookie } })
    expect(other.statusCode).toBe(401)
  })

  it('entwertet beim Passwortwechsel offene Links zum Zurücksetzen, aber keine fremden', async () => {
    const u = await registerUser(ctx.app)
    const someoneElse = await registerUser(ctx.app)
    for (const email of [u.email, someoneElse.email]) {
      await ctx.app.inject({ method: 'POST', url: '/api/auth/password-reset/request', payload: { email } })
    }
    const change = await ctx.app.inject({
      method: 'POST',
      url: '/api/me/password',
      headers: { cookie: u.cookie },
      payload: { currentPassword: u.body.password, newPassword: 'anderes-passwort-2' },
    })
    expect(change.statusCode).toBe(204)

    const [mine, foreign] = ctx.mailer.sent.map((mail) => resetToken(mail.text))
    const confirm = (token: string | undefined) =>
      ctx.app.inject({
        method: 'POST',
        url: '/api/auth/password-reset/confirm',
        payload: { token, password: 'passwort-von-fremden' },
      })
    const late = await confirm(mine)
    expect(late.statusCode).toBe(400)
    expect(late.json().error.code).toBe('invalid_token')
    expect((await confirm(foreign)).statusCode).toBe(204)
  })

  it('löscht beim Passwortwechsel alle Push-Abos der Person, aber keine fremden', async () => {
    const u = await registerUser(ctx.app)
    const someoneElse = await registerUser(ctx.app)
    await addDevice(ctx.db, u.id)
    await addDevice(ctx.db, u.id)
    const foreign = await addDevice(ctx.db, someoneElse.id)

    // Mit falschem Passwort ändert sich nichts.
    const wrong = await ctx.app.inject({
      method: 'POST',
      url: '/api/me/password',
      headers: { cookie: u.cookie },
      payload: { currentPassword: 'falsch-falsch', newPassword: 'anderes-passwort-2' },
    })
    expect(wrong.statusCode).toBe(401)
    expect(await ctx.db.selectFrom('push_subscription').select('id').execute()).toHaveLength(3)

    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/me/password',
      headers: { cookie: u.cookie },
      payload: { currentPassword: u.body.password, newPassword: 'anderes-passwort-2' },
    })
    expect(res.statusCode).toBe(204)
    const left = await ctx.db.selectFrom('push_subscription').select(['id', 'user_id']).execute()
    expect(left).toEqual([{ id: foreign.id, user_id: someoneElse.id }])
    const me = await ctx.app.inject({ method: 'GET', url: '/api/me', headers: { cookie: u.cookie } })
    expect(me.json().user.pushDeviceCount).toBe(0)
  })

  it('liefert eine Datenauskunft ohne Passwort-Hash', async () => {
    const u = await registerUser(ctx.app)
    const res = await ctx.app.inject({ method: 'GET', url: '/api/me/export', headers: { cookie: u.cookie } })
    expect(res.statusCode).toBe(200)
    expect(res.body).not.toContain('argon2')
    expect(res.json().profile.email).toBe(u.email)
  })
})

describe('Verfügbarkeit', () => {
  it('ersetzt die Zeitfenster im aktiven Jahr', async () => {
    await createFestival(ctx.db)
    const u = await registerUser(ctx.app)
    const slots = [
      { kind: 'festival', startsAt: hoursFromNow(30), endsAt: hoursFromNow(36) },
      { kind: 'setup', startsAt: hoursFromNow(2), endsAt: hoursFromNow(8) },
    ]
    const put = await ctx.app.inject({
      method: 'PUT',
      url: '/api/me/availability',
      headers: { cookie: u.cookie },
      payload: { slots },
    })
    expect(put.statusCode).toBe(200)
    const get = await ctx.app.inject({ method: 'GET', url: '/api/me/availability', headers: { cookie: u.cookie } })
    expect(get.json().slots.map((s: { kind: string }) => s.kind)).toEqual(['setup', 'festival'])
  })

  it('lehnt Zeitfenster ab, die vor ihrem Beginn enden', async () => {
    await createFestival(ctx.db)
    const u = await registerUser(ctx.app)
    const res = await ctx.app.inject({
      method: 'PUT',
      url: '/api/me/availability',
      headers: { cookie: u.cookie },
      payload: { slots: [{ kind: 'festival', startsAt: hoursFromNow(10), endsAt: hoursFromNow(5) }] },
    })
    expect(res.statusCode).toBe(400)
  })
})

describe('QR-Code', () => {
  it('liefert ein persönliches Token und kann es erneuern', async () => {
    const u = await registerUser(ctx.app)
    const a = await ctx.app.inject({ method: 'GET', url: '/api/me/qr', headers: { cookie: u.cookie } })
    expect(a.json().payload).toMatch(/^ROA1:[A-Za-z0-9_-]{20,}$/)
    const b = await ctx.app.inject({ method: 'POST', url: '/api/me/qr/rotate', headers: { cookie: u.cookie } })
    expect(b.json().payload).not.toBe(a.json().payload)
  })
})
