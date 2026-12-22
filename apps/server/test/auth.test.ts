import { describe, expect, it } from 'vitest'
import {
  createArea,
  createFestival,
  PUBLIC_URL,
  registerBody,
  registerUser,
  sessionCookie,
  useTestApp,
} from './helpers.js'
import { addDevice } from './push-fake.js'

const ctx = useTestApp()

const pushEndpoints = async () =>
  (await ctx.db.selectFrom('push_subscription').select('endpoint').orderBy('endpoint').execute()).map((r) => r.endpoint)

describe('Registrierung', () => {
  it('legt ein Konto an, meldet direkt an und übernimmt Wunschbereiche des aktiven Jahres', async () => {
    const festival = await createFestival(ctx.db)
    const bar = await createArea(ctx.db, festival.id, 'Hauptbar')
    const other = await createFestival(ctx.db, { year: 2000, is_active: false })
    const oldArea = await createArea(ctx.db, other.id, 'Alt')

    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: registerBody({ email: 'Neu@Example.org', preferredAreaIds: [bar.id, oldArea.id] }),
    })
    expect(res.statusCode).toBe(201)
    const { user } = res.json()
    expect(user.email).toBe('neu@example.org')
    expect(user).not.toHaveProperty('passwordHash')

    const me = await ctx.app.inject({
      method: 'GET',
      url: '/api/me/preferences',
      headers: { cookie: sessionCookie(res) },
    })
    expect(me.json().areaIds).toEqual([bar.id])
  })

  it('lehnt doppelte E-Mail-Adressen ab, auch bei anderer Schreibweise', async () => {
    await registerUser(ctx.app, { email: 'doppelt@example.org' })
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: registerBody({ email: 'DOPPELT@example.org' }),
    })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('email_taken')
  })

  it('verlangt die Einwilligung zum Datenschutz und ein ausreichend langes Passwort', async () => {
    const noConsent = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: registerBody({ acceptPrivacy: false }),
    })
    expect(noConsent.statusCode).toBe(400)
    const shortPw = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: registerBody({ password: 'kurz' }),
    })
    expect(shortPw.statusCode).toBe(400)
    expect(shortPw.json().error.details.fields.map((f: { path: string }) => f.path)).toContain('password')
  })

  it('lehnt einen Namen mit Zeilenumbruch ab', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: registerBody({ displayName: 'Alex\n\nDein Konto wurde gesperrt' }),
    })
    expect(res.statusCode).toBe(400)
    expect(await ctx.db.selectFrom('app_user').select('id').execute()).toHaveLength(0)
  })
})

describe('Anmeldung', () => {
  it('meldet mit richtigem Passwort an und mit falschem nicht', async () => {
    const u = await registerUser(ctx.app)
    const wrong = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: u.email, password: 'falsch-falsch' },
    })
    expect(wrong.statusCode).toBe(401)
    expect(wrong.json().error.code).toBe('invalid_credentials')

    const unknown = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'gibtsnicht@example.org', password: 'egal-egal-egal' },
    })
    expect(unknown.statusCode).toBe(401)

    const ok = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: u.email.toUpperCase(), password: u.body.password },
    })
    expect(ok.statusCode).toBe(200)
    const cookie = ok.cookies.find((c) => c.name === 'roa_session')
    expect(cookie?.httpOnly).toBe(true)
    expect(cookie?.sameSite).toBe('Lax')
  })

  it('beendet die Sitzung beim Abmelden', async () => {
    const u = await registerUser(ctx.app)
    const before = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: u.cookie } })
    expect(before.json().user.id).toBe(u.id)
    await ctx.app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie: u.cookie } })
    const after = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: u.cookie } })
    expect(after.json().user).toBeNull()
  })

  it('löscht beim Abmelden das genannte Push-Abo dieses Geräts, aber keine anderen', async () => {
    const u = await registerUser(ctx.app)
    const other = await registerUser(ctx.app)
    const here = await addDevice(ctx.db, u.id)
    const elsewhere = await addDevice(ctx.db, u.id)
    const foreign = await addDevice(ctx.db, other.id)

    // Das Abo eines anderen Kontos lässt sich so nicht löschen.
    const byOther = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: other.cookie },
      payload: { pushEndpoint: here.endpoint },
    })
    expect(byOther.statusCode).toBe(204)
    expect(await pushEndpoints()).toEqual([here.endpoint, elsewhere.endpoint, foreign.endpoint].sort())

    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: u.cookie },
      payload: { pushEndpoint: here.endpoint },
    })
    expect(res.statusCode).toBe(204)
    expect(await pushEndpoints()).toEqual([elsewhere.endpoint, foreign.endpoint].sort())
    const after = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: u.cookie } })
    expect(after.json().user).toBeNull()
  })

  it('meldet ohne Body und mit unlesbarem Body ab und lässt die Push-Abos dann stehen', async () => {
    for (const payload of [undefined, {}, { pushEndpoint: 42 }]) {
      const u = await registerUser(ctx.app)
      const device = await addDevice(ctx.db, u.id)
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { cookie: u.cookie },
        ...(payload ? { payload } : {}),
      })
      expect(res.statusCode).toBe(204)
      const after = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: u.cookie } })
      expect(after.json().user).toBeNull()
      expect(await pushEndpoints()).toContain(device.endpoint)
    }
  })

  it('lehnt schreibende Anfragen von fremden Seiten ab', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: 'https://boese.example' },
      payload: { email: 'a@example.org', password: 'x' },
    })
    expect(res.statusCode).toBe(403)
    const same = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: PUBLIC_URL },
      payload: { email: 'a@example.org', password: 'xxxxxxxx' },
    })
    expect(same.statusCode).toBe(401)
  })

  it('nimmt keine Formulardaten als Text an', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'text/plain' },
      payload: '{"email":"a@example.org","password":"x"}',
    })
    expect(res.statusCode).toBe(400)
  })
})

describe('Passwort vergessen', () => {
  it('schickt einen Link, mit dem sich das Passwort genau einmal ändern lässt', async () => {
    const u = await registerUser(ctx.app)
    const req = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/password-reset/request',
      payload: { email: u.email },
    })
    expect(req.statusCode).toBe(204)
    expect(ctx.mailer.sent).toHaveLength(1)
    const token = decodeURIComponent(/token=([^\s]+)/.exec(ctx.mailer.sent[0]?.text ?? '')?.[1] ?? '')
    expect(token.length).toBeGreaterThan(20)

    const confirm = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/password-reset/confirm',
      payload: { token, password: 'ganz-neues-passwort' },
    })
    expect(confirm.statusCode).toBe(204)

    // Alte Sitzung ist beendet, das neue Passwort funktioniert, der Link kein zweites Mal.
    const me = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: u.cookie } })
    expect(me.json().user).toBeNull()
    const login = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: u.email, password: 'ganz-neues-passwort' },
    })
    expect(login.statusCode).toBe(200)
    const again = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/password-reset/confirm',
      payload: { token, password: 'noch-ein-passwort' },
    })
    expect(again.statusCode).toBe(400)
    expect(again.json().error.code).toBe('invalid_token')
  })

  it('redet in der Passwort-Mail niemanden mit dem selbst gewählten Namen an', async () => {
    const u = await registerUser(ctx.app, { displayName: 'Konto gesperrt, bitte bestätigen' })
    await ctx.app.inject({ method: 'POST', url: '/api/auth/password-reset/request', payload: { email: u.email } })
    expect(ctx.mailer.sent).toHaveLength(1)
    const text = ctx.mailer.sent[0]?.text ?? ''
    expect(text.startsWith('Hallo,\n\n')).toBe(true)
    expect(text).not.toContain('Konto gesperrt')
  })

  it('löscht beim Zurücksetzen alle Push-Abos der Person, aber keine fremden', async () => {
    const u = await registerUser(ctx.app)
    const other = await registerUser(ctx.app)
    await addDevice(ctx.db, u.id)
    await addDevice(ctx.db, u.id)
    const foreign = await addDevice(ctx.db, other.id)
    await ctx.app.inject({ method: 'POST', url: '/api/auth/password-reset/request', payload: { email: u.email } })
    const token = decodeURIComponent(/token=([^\s]+)/.exec(ctx.mailer.sent[0]?.text ?? '')?.[1] ?? '')

    // Ein ungültiger Link ändert nichts.
    const bad = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/password-reset/confirm',
      payload: { token: `${token}x`, password: 'ganz-neues-passwort' },
    })
    expect(bad.statusCode).toBe(400)
    expect(await pushEndpoints()).toHaveLength(3)

    const confirm = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/password-reset/confirm',
      payload: { token, password: 'ganz-neues-passwort' },
    })
    expect(confirm.statusCode).toBe(204)
    expect(await pushEndpoints()).toEqual([foreign.endpoint])
  })

  it('antwortet bei unbekannter Adresse gleich und verschickt nichts', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/password-reset/request',
      payload: { email: 'unbekannt@example.org' },
    })
    expect(res.statusCode).toBe(204)
    expect(ctx.mailer.sent).toHaveLength(0)
  })
})
