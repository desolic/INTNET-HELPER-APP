import { afterAll, describe, expect, it } from 'vitest'
import { type AppOptions, buildApp } from '../src/app.js'
import { loadConfig } from '../src/config.js'
import { createMemoryMailer } from '../src/lib/mailer.js'
import { PUBLIC_URL, registerUser, useTestApp } from './helpers.js'

const ctx = useTestApp()

/** App mit eigenem Protokoll. Jede Zeile ist ein JSON-Objekt. */
async function appWithLog(env: Record<string, string>, options: Partial<AppOptions> = {}) {
  const log: { level: number; msg: string; req?: Record<string, unknown> }[] = []
  const app = await buildApp({
    config: loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'postgres://x', PUBLIC_URL, ...env }),
    db: ctx.db,
    logger: { write: (line) => log.push(JSON.parse(line)) },
    ...options,
  })
  apps.push(app)
  return { app, log }
}
const apps: { close(): Promise<void> }[] = []
afterAll(async () => {
  for (const app of apps) await app.close()
})

describe('Antworten der API', () => {
  it('dürfen nicht zwischengespeichert werden, auch Fehler nicht', async () => {
    const user = await registerUser(ctx.app)
    const cookie = user.cookie
    const expected = {
      profile: [200, await ctx.app.inject({ method: 'GET', url: '/api/me', headers: { cookie } })],
      export: [200, await ctx.app.inject({ method: 'GET', url: '/api/me/export', headers: { cookie } })],
      withQuery: [200, await ctx.app.inject({ method: 'GET', url: '/api/auth/me?x=1', headers: { cookie } })],
      anonymous: [401, await ctx.app.inject({ method: 'GET', url: '/api/me' })],
      invalid: [
        400,
        await ctx.app.inject({ method: 'PATCH', url: '/api/me', headers: { cookie }, payload: { birthYear: 1 } }),
      ],
      foreignOrigin: [
        403,
        await ctx.app.inject({ method: 'POST', url: '/api/auth/logout', headers: { origin: 'https://boese.example' } }),
      ],
      unknownRoute: [404, await ctx.app.inject({ method: 'GET', url: '/api/gibtsnicht' })],
    } as const
    for (const [name, [status, res]] of Object.entries(expected)) {
      expect(res.statusCode, name).toBe(status)
      expect(res.headers['cache-control'], name).toBe('no-store')
    }
  })
})

describe('Protokoll', () => {
  it('nennt von einer Anfrage die Adresse ohne Abfrageteil: Darin steht der Link für ein neues Passwort', async () => {
    const { app, log } = await appWithLog({}, { mailer: createMemoryMailer() })
    await app.inject({ method: 'GET', url: '/passwort-neu?token=streng-geheim', remoteAddress: '203.0.113.7' })
    expect(log.find((line) => line.req)?.req).toMatchObject({
      method: 'GET',
      url: '/passwort-neu',
      remoteAddress: '203.0.113.7',
    })
    expect(JSON.stringify(log)).not.toContain('streng-geheim')
  })

  it('nennt keine E-Mail-Adresse, wenn der Mailserver einen Passwort-Link ablehnt', async () => {
    const mailer = createMemoryMailer()
    const { app, log } = await appWithLog({}, { mailer })
    const user = await registerUser(app)
    // So meldet nodemailer eine Ablehnung des Empfängers.
    const response = `550 5.1.1 <${user.email}>: Recipient address rejected`
    mailer.failNext(
      Object.assign(new Error(`Can't send mail - all recipients were rejected: ${response}`), {
        code: 'EENVELOPE',
        command: 'RCPT TO',
        responseCode: 550,
        rejected: [user.email],
        response,
      }),
    )
    const payload = { email: user.email }
    const res = await app.inject({ method: 'POST', url: '/api/auth/password-reset/request', payload })
    expect(res.statusCode).toBe(500)
    const lines = JSON.stringify(log)
    expect(lines).toContain('Recipient address rejected')
    expect(lines).not.toContain(user.email)
  })

  it('warnt beim Start, wenn die App über https läuft, aber keine E-Mails verschickt', async () => {
    const warnings = async (env: Record<string, string>) =>
      (await appWithLog(env)).log.filter((line) => line.level >= 40).map((line) => line.msg)
    const https = { PUBLIC_URL: 'https://helfer.example.org' }
    expect(await warnings(https)).toEqual([expect.stringContaining('SMTP_URL fehlt')])
    expect(await warnings({ ...https, SMTP_URL: 'smtp://mail.example.org' })).toEqual([])
    expect(await warnings({})).toEqual([])
  })
})
