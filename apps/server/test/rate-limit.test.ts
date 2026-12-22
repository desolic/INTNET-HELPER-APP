import { describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config.js'
import { registerUser, useTestApp } from './helpers.js'

const ctx = useTestApp({ rateLimit: true })

const login = (options: { remoteAddress?: string; forwardedFor?: string } = {}) =>
  ctx.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { email: 'x@example.org', password: 'falsch-falsch' },
    ...(options.remoteAddress ? { remoteAddress: options.remoteAddress } : {}),
    ...(options.forwardedFor ? { headers: { 'x-forwarded-for': options.forwardedFor } } : {}),
  })

describe('Anfragegrenzen', () => {
  it('bremst wiederholte Anmeldeversuche', async () => {
    const codes: number[] = []
    for (let i = 0; i < 12; i++) codes.push((await login()).statusCode)
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true)
    expect(codes.at(-1)).toBe(429)
  })

  it('lässt sich nicht mit wechselndem X-Forwarded-For umgehen, wenn die Anfrage nicht von einem vertrauten Proxy kommt', async () => {
    const codes: number[] = []
    for (let i = 0; i < 12; i++) {
      codes.push((await login({ remoteAddress: '203.0.113.9', forwardedFor: `198.51.100.${i + 1}` })).statusCode)
    }
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true)
    expect(codes.slice(10)).toEqual([429, 429])
  })

  it('zählt hinter dem vertrauten Proxy auf demselben Rechner die weitergereichte Adresse des Aufrufers', async () => {
    // Standard für TRUST_PROXY ist loopback. Jeder Aufrufer hinter dem Proxy hat sein eigenes Kontingent.
    const codes: number[] = []
    for (let i = 0; i < 12; i++) {
      codes.push((await login({ remoteAddress: '127.0.0.1', forwardedFor: `192.0.2.${i + 1}` })).statusCode)
    }
    expect(codes.every((c) => c === 401)).toBe(true)
  })

  it('zählt auf Routen mit Anmeldung je Konto: gleiche Adresse teilt kein Kontingent, neue Adresse bringt kein neues', async () => {
    const a = await registerUser(ctx.app)
    const b = await registerUser(ctx.app)
    const test = (cookie: string, remoteAddress = '203.0.113.20') =>
      ctx.app.inject({ method: 'POST', url: '/api/me/notifications/test', headers: { cookie }, remoteAddress })

    // Grenze: 3 in 10 Minuten.
    const first = [await test(a.cookie), await test(a.cookie), await test(a.cookie)]
    expect(first.map((r) => r.statusCode)).toEqual([200, 200, 200])
    expect((await test(a.cookie)).statusCode).toBe(429)
    // Eine andere Person hinter derselben Adresse ist davon nicht betroffen.
    expect((await test(b.cookie)).statusCode).toBe(200)
    // Dieselbe Person von einer anderen Adresse bleibt gebremst.
    expect((await test(a.cookie, '203.0.113.21')).statusCode).toBe(429)
    expect(ctx.mailer.sent).toHaveLength(4)
  })

  it('zählt ohne Anmeldung auch auf diesen Routen je IP-Adresse', async () => {
    const anonymous = (remoteAddress: string) =>
      ctx.app.inject({ method: 'POST', url: '/api/me/notifications/test', remoteAddress })
    const codes: number[] = []
    for (let i = 0; i < 4; i++) codes.push((await anonymous('203.0.113.30')).statusCode)
    expect(codes).toEqual([401, 401, 401, 429])
    expect((await anonymous('203.0.113.31')).statusCode).toBe(401)
  })
})

describe('Vertraute Proxys (TRUST_PROXY)', () => {
  const base = { DATABASE_URL: 'postgres://x', SESSION_SECRET: 'x'.repeat(32) }

  it('vertraut ohne Angabe nur Proxys auf demselben Rechner', () => {
    expect(loadConfig(base).TRUST_PROXY).toEqual(['loopback'])
    expect(loadConfig({ ...base, TRUST_PROXY: '' }).TRUST_PROXY).toEqual(['loopback'])
  })

  it('nimmt Adressen, Netze und Bereichsnamen an', () => {
    const list = loadConfig({ ...base, TRUST_PROXY: ' 172.18.0.0/16, 10.0.0.5 , fd00::/8, Loopback ' }).TRUST_PROXY
    expect(list).toEqual(['172.18.0.0/16', '10.0.0.5', 'fd00::/8', 'loopback'])
  })

  it('lehnt alles andere schon beim Start ab', () => {
    for (const value of ['true', 'proxy.example.org', '172.18.0.0/33', '10.0.0.0/8/8', 'fd00::/129', '10.0.0.0/0']) {
      expect(() => loadConfig({ ...base, TRUST_PROXY: value }), value).toThrow(/TRUST_PROXY/)
    }
  })
})
