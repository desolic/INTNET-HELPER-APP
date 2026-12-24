import { describe, expect, it } from 'vitest'
import { registerUser, useTestApp } from './helpers.js'
import { createFakePush } from './push-fake.js'

// Eigene Datei: Die Zähler gelten für die ganze App, und jede Datei baut ihre eigene.
const ctx = useTestApp({ rateLimit: true, pushTransport: createFakePush().transport })

// Die Registrierung ist auf 5 je Minute und Adresse begrenzt. Deshalb bekommt hier jede ihre eigene Adresse.
let registrations = 0
const register = () => {
  registrations += 1
  return registerUser(ctx.app, {}, `198.51.100.${registrations}`)
}

describe('Anfragegrenzen je Konto', () => {
  // Der Inhalt der Anfragen ist ungültig: Gezählt wird vor der Prüfung.
  it.each([
    { method: 'PUT', url: '/api/push/subscription', max: 20 },
    { method: 'POST', url: '/api/me/password', max: 10 },
    { method: 'POST', url: '/api/shifts/1/signup', max: 30 },
    // Beim Schichtwechsel scannen mehrere Bereichsleitungen im selben WLAN.
    { method: 'POST', url: '/api/lead/scan', max: 120 },
  ] as const)('$method $url: $max Anfragen, unabhängig von der Adresse', async ({ method, url, max }) => {
    const a = await register()
    const b = await register()
    const send = async (cookie: string, remoteAddress: string) =>
      (await ctx.app.inject({ method, url, headers: { cookie }, remoteAddress, payload: {} })).statusCode

    for (let i = 0; i < max; i++) expect(await send(a.cookie, '203.0.113.50')).not.toBe(429)
    expect(await send(a.cookie, '203.0.113.50')).toBe(429)
    // Dieselbe Person von einer anderen Adresse bleibt gebremst, eine andere Person hinter derselben Adresse nicht.
    expect(await send(a.cookie, '203.0.113.51')).toBe(429)
    expect(await send(b.cookie, '203.0.113.50')).not.toBe(429)
  })
})

describe('Anfragegrenzen je IP-Adresse', () => {
  it('begrenzt Links für ein neues Passwort auf 5 in der Minute', async () => {
    const { email } = await register()
    const request = async (remoteAddress: string) =>
      (
        await ctx.app.inject({
          method: 'POST',
          url: '/api/auth/password-reset/request',
          remoteAddress,
          payload: { email },
        })
      ).statusCode
    for (let i = 0; i < 5; i++) expect(await request('203.0.113.80')).toBe(204)
    expect(await request('203.0.113.80')).toBe(429)
    expect(ctx.mailer.sent).toHaveLength(5)
  })

  it('bremst die öffentliche Empfangsbestätigung nach 300 Anfragen in der Minute', async () => {
    const ack = async (remoteAddress: string) =>
      (await ctx.app.inject({ method: 'POST', url: '/api/push/ack', remoteAddress, payload: {} })).statusCode
    for (let i = 0; i < 300; i++) expect(await ack('203.0.113.60')).toBe(204)
    expect(await ack('203.0.113.60')).toBe(429)
    expect(await ack('203.0.113.61')).toBe(204)
  })

  it('begrenzt Test-Benachrichtigungen zusätzlich auf 60 je Adresse, auch mit immer neuen Konten', async () => {
    const test = async (cookie: string, remoteAddress = '203.0.113.70') =>
      ctx.app.inject({ method: 'POST', url: '/api/me/notifications/test', headers: { cookie }, remoteAddress })
    for (let i = 0; i < 20; i++) {
      const { cookie } = await register()
      for (let n = 0; n < 3; n++) expect((await test(cookie)).statusCode).toBe(200)
      // Der vierte Versuch scheitert am Kontingent des Kontos und zählt nicht für die Adresse.
      expect((await test(cookie)).statusCode).toBe(429)
    }
    const next = await register()
    const blocked = await test(next.cookie)
    expect(blocked.statusCode).toBe(429)
    expect(blocked.json().error.code).toBe('rate_limited')
    expect((await test(next.cookie, '203.0.113.71')).statusCode).toBe(200)
    expect(ctx.mailer.sent).toHaveLength(61)
  })
})
