import type { LightMyRequestResponse } from 'fastify'
import { sql } from 'kysely'
import { describe, expect, it, vi } from 'vitest'
import {
  ageSessions,
  createArea,
  createFestival,
  hoursFromNow,
  PUBLIC_URL,
  registerBody,
  registerUser,
  resetToken,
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

  it('meldet eine vergebene Adresse auch bei zwei gleichzeitigen Registrierungen', async () => {
    const register = () =>
      ctx.app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: registerBody({ email: 'gleich@example.org' }),
      })
    const [first, second] = (await Promise.all([register(), register()])).toSorted(
      (a, b) => a.statusCode - b.statusCode,
    )
    expect(first?.statusCode).toBe(201)
    expect(second?.statusCode).toBe(409)
    expect(second?.json().error.code).toBe('email_taken')
    expect(second?.cookies).toHaveLength(0)
    expect(await ctx.db.selectFrom('app_user').select('id').execute()).toHaveLength(1)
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

  it('beendet eine abgelaufene Sitzung', async () => {
    const u = await registerUser(ctx.app)
    await ctx.db
      .updateTable('user_session')
      .set({ expires_at: hoursFromNow(-0.01) })
      .execute()
    const me = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: u.cookie } })
    expect(me.json().user).toBeNull()
    expect(await ctx.db.selectFrom('user_session').selectAll().execute()).toEqual([])
  })

  it('verlängert bei Nutzung auch das Cookie, höchstens einmal je Stunde', async () => {
    const u = await registerUser(ctx.app)
    await ageSessions(ctx.db, u.id)
    const me = () => ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: u.cookie } })

    const res = await me()
    expect(res.json().user.id).toBe(u.id)
    // Dasselbe Token mit voller Laufzeit und denselben Schutzangaben wie bei der Anmeldung.
    expect(sessionCookie(res)).toBe(u.cookie)
    expect(res.cookies).toHaveLength(1)
    expect(res.cookies[0]).toMatchObject({ path: '/', maxAge: 180 * 86400, httpOnly: true, sameSite: 'Lax' })
    const session = await ctx.db.selectFrom('user_session').select('expires_at').executeTakeFirstOrThrow()
    expect(new Date(session.expires_at).getTime()).toBeGreaterThan(Date.now() + 179 * 86400_000)

    expect((await me()).cookies).toHaveLength(0)
  })

  it('löscht das Cookie beim Abmelden auch dann, wenn die Sitzung in derselben Anfrage verlängert würde', async () => {
    const u = await registerUser(ctx.app)
    await ageSessions(ctx.db, u.id)
    const res = await ctx.app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie: u.cookie } })
    expect(res.statusCode).toBe(204)
    expect(res.cookies).toHaveLength(1)
    expect(res.cookies[0]).toMatchObject({ name: 'roa_session', value: '', path: '/' })
    expect(res.cookies[0]?.expires?.getTime()).toBeLessThan(Date.now())
  })

  it('setzt bei einer neuen Anmeldung nur das neue Cookie, auch wenn die alte Sitzung noch gilt', async () => {
    const u = await registerUser(ctx.app)
    await ageSessions(ctx.db, u.id)
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { cookie: u.cookie },
      payload: { email: u.email, password: u.body.password },
    })
    expect(res.statusCode).toBe(200)
    expect(res.cookies).toHaveLength(1)
    expect(sessionCookie(res)).not.toBe(u.cookie)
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
    const token = resetToken(ctx.mailer.sent[0]?.text)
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

  it('entwertet mit dem neuen Passwort auch alle anderen offenen Links der Person, aber keine fremden', async () => {
    const u = await registerUser(ctx.app)
    const other = await registerUser(ctx.app)
    for (const email of [u.email, u.email, other.email]) {
      await ctx.app.inject({ method: 'POST', url: '/api/auth/password-reset/request', payload: { email } })
    }
    const [older = '', newer = '', foreign = ''] = ctx.mailer.sent.map((mail) => resetToken(mail.text))
    const confirm = (token: string, password: string) =>
      ctx.app.inject({ method: 'POST', url: '/api/auth/password-reset/confirm', payload: { token, password } })

    expect((await confirm(newer, 'ganz-neues-passwort')).statusCode).toBe(204)
    const late = await confirm(older, 'passwort-von-fremden')
    expect(late.statusCode).toBe(400)
    expect(late.json().error.code).toBe('invalid_token')
    expect((await confirm(foreign, 'eigenes-neues-passwort')).statusCode).toBe(204)
  })

  /**
   * Startet die Anfragen nacheinander, während das Konto gesperrt ist: Jede hält dann schon alles, was sie vor dem Konto
   * gesperrt hat. Danach gibt es das Konto frei und liefert die Antworten.
   */
  async function whileAccountIsLocked(userId: string, requests: (() => Promise<LightMyRequestResponse>)[]) {
    const waiting = async () =>
      (
        await sql<{ n: number }>`
          select count(*) as n from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'
        `.execute(ctx.db)
      ).rows[0]?.n
    const pending = await ctx.db.transaction().execute(async (trx) => {
      await trx.selectFrom('app_user').select('id').where('id', '=', userId).forUpdate().execute()
      const started: Promise<LightMyRequestResponse>[] = []
      for (const request of requests) {
        started.push(request())
        await vi.waitFor(async () => expect(await waiting()).toBe(started.length), { timeout: 5_000 })
      }
      return started
    })
    return Promise.all(pending)
  }

  it('bricht keine Anfrage ab, wenn zwei offene Links gleichzeitig eingelöst werden', async () => {
    const u = await registerUser(ctx.app)
    for (let i = 0; i < 2; i++) {
      await ctx.app.inject({ method: 'POST', url: '/api/auth/password-reset/request', payload: { email: u.email } })
    }
    const tokens = ctx.mailer.sent.map((mail) => resetToken(mail.text))
    const responses = await whileAccountIsLocked(
      u.id,
      tokens.map((token) => async () => {
        const payload = { token, password: 'ganz-neues-passwort' }
        return ctx.app.inject({ method: 'POST', url: '/api/auth/password-reset/confirm', payload })
      }),
    )
    expect(responses.map((r) => r.statusCode).sort()).toEqual([204, 400])
  })

  it('bricht keine Anfrage ab, wenn gleichzeitig ein Link eingelöst und das Passwort im Profil geändert wird', async () => {
    const u = await registerUser(ctx.app)
    for (let i = 0; i < 2; i++) {
      await ctx.app.inject({ method: 'POST', url: '/api/auth/password-reset/request', payload: { email: u.email } })
    }
    const responses = await whileAccountIsLocked(u.id, [
      async () => {
        const payload = { token: resetToken(ctx.mailer.sent[1]?.text), password: 'ganz-neues-passwort' }
        return ctx.app.inject({ method: 'POST', url: '/api/auth/password-reset/confirm', payload })
      },
      async () => {
        const payload = { currentPassword: u.body.password, newPassword: 'anderes-passwort-2' }
        return ctx.app.inject({ method: 'POST', url: '/api/me/password', headers: { cookie: u.cookie }, payload })
      },
    ])
    // Beide haben das alte Passwort geprüft. Das neue aus dem Link darf der Wechsel im Profil nicht mehr ersetzen.
    expect(responses.map((r) => r.statusCode)).toEqual([204, 401])
    const login = async (password: string) =>
      (await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: u.email, password } }))
        .statusCode
    expect(await login('ganz-neues-passwort')).toBe(200)
    expect(await login('anderes-passwort-2')).toBe(401)
  })

  it.each([
    ['Anmeldung', 'POST', '/api/auth/login'],
    ['Kontolöschung', 'DELETE', '/api/me'],
  ] as const)(
    'lässt eine %s mit dem alten Passwort nicht mehr zu, wenn gleichzeitig ein Link eingelöst wird',
    async (_name, method, url) => {
      const u = await registerUser(ctx.app)
      await ctx.app.inject({ method: 'POST', url: '/api/auth/password-reset/request', payload: { email: u.email } })
      const responses = await whileAccountIsLocked(u.id, [
        async () => {
          const payload = { token: resetToken(ctx.mailer.sent[0]?.text), password: 'ganz-neues-passwort' }
          return ctx.app.inject({ method: 'POST', url: '/api/auth/password-reset/confirm', payload })
        },
        async () => {
          const { password } = u.body
          const payload = method === 'POST' ? { email: u.email, password } : { password }
          return ctx.app.inject({ method, url, headers: { cookie: u.cookie }, payload })
        },
      ])
      expect(responses.map((r) => r.statusCode)).toEqual([204, 401])
      expect(await ctx.db.selectFrom('user_session').select('user_id').execute()).toEqual([])
      expect(await ctx.db.selectFrom('app_user').select('id').execute()).toEqual([{ id: u.id }])
    },
  )

  it('nimmt einen abgelaufenen Link nicht mehr an', async () => {
    const u = await registerUser(ctx.app)
    await ctx.app.inject({ method: 'POST', url: '/api/auth/password-reset/request', payload: { email: u.email } })
    await ctx.db
      .updateTable('password_reset')
      .set({ expires_at: hoursFromNow(-0.01) })
      .execute()
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/password-reset/confirm',
      payload: { token: resetToken(ctx.mailer.sent[0]?.text), password: 'ganz-neues-passwort' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('invalid_token')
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
    const token = resetToken(ctx.mailer.sent[0]?.text)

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

describe('Mit https', () => {
  const secure = useTestApp({ env: { PUBLIC_URL: 'https://helfer.example.org' } })

  it('schickt das Sitzungs-Cookie nur über verschlüsselte Verbindungen', async () => {
    const res = await secure.app.inject({ method: 'POST', url: '/api/auth/register', payload: registerBody() })
    expect(res.cookies.find((c) => c.name === 'roa_session')).toMatchObject({
      secure: true,
      httpOnly: true,
      sameSite: 'Lax',
    })
  })
})
