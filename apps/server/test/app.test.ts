import { Agent, get as httpGet } from 'node:http'
import { type AddressInfo, connect } from 'node:net'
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

describe('Beenden', () => {
  it('beantwortet laufende Anfragen und wartet danach nicht auf deren offene Verbindungen', async () => {
    const { app } = await appWithLog({}, { mailer: createMemoryMailer() })
    let release = () => {}
    const running = new Promise<void>((resolve) => {
      app.get('/langsam', async () => {
        resolve()
        await new Promise<void>((done) => {
          release = done
        })
        return { ok: true }
      })
    })
    await app.listen({ port: 0, host: '127.0.0.1' })
    // Wie ein Browser oder Reverse Proxy: Die Verbindung bleibt nach der Antwort für die nächste Anfrage offen.
    const agent = new Agent({ keepAlive: true })
    try {
      const { port } = app.server.address() as AddressInfo
      const status = new Promise((resolve, reject) => {
        const request = httpGet({ host: '127.0.0.1', port, path: '/langsam', agent }, (res) => {
          res.resume()
          res.on('end', () => resolve(res.statusCode))
        })
        request.on('error', reject)
      })
      await running
      const closed = app.close().then(() => 'beendet')
      // Fastify hat die unbenutzten Verbindungen jetzt geschlossen, diese gehört noch nicht dazu.
      await new Promise((resolve) => setTimeout(resolve, 200))
      release()
      expect(await status).toBe(200)
      const waiting = new Promise((resolve) => setTimeout(() => resolve('hängt'), 3000))
      expect(await Promise.race([closed, waiting])).toBe('beendet')
    } finally {
      agent.destroy()
    }
  })
})

describe('Beenden mit offenen Verbindungen', () => {
  /** App auf einem freien Port */
  async function listening(prepare: (app: Awaited<ReturnType<typeof appWithLog>>['app']) => void = () => undefined) {
    const { app } = await appWithLog({}, { mailer: createMemoryMailer() })
    prepare(app)
    await app.listen({ port: 0, host: '127.0.0.1' })
    return { app, port: (app.server.address() as AddressInfo).port }
  }

  it.each([
    ['noch nichts', ''],
    ['nur einen Teil der Kopfzeilen', 'GET /api/health HTTP/1.1\r\nHost: x\r\n'],
  ])(
    'wartet nicht unbegrenzt auf eine Verbindung, die %s geschickt hat',
    async (_name, data) => {
      const { app, port } = await listening()
      const socket = connect(port, '127.0.0.1')
      socket.on('error', () => undefined)
      await new Promise((resolve) => socket.once('connect', resolve))
      if (data) socket.write(data)
      await new Promise((resolve) => setTimeout(resolve, 100))
      try {
        const waiting = new Promise((resolve) => setTimeout(() => resolve('hängt'), 8000))
        expect(await Promise.race([app.close().then(() => 'beendet'), waiting])).toBe('beendet')
      } finally {
        socket.destroy()
      }
    },
    15_000,
  )

  it('schickt eine große Antwort vollständig, auch wenn die Gegenseite langsam liest', async () => {
    const body = Buffer.alloc(12_000_000, 'x')
    let started = () => {}
    const running = new Promise<void>((resolve) => {
      started = resolve
    })
    const { app, port } = await listening((server) =>
      server.get('/gross', async () => {
        started()
        await new Promise((resolve) => setTimeout(resolve, 100))
        return body
      }),
    )
    const received = new Promise<number>((resolve, reject) => {
      const request = httpGet(
        { host: '127.0.0.1', port, path: '/gross', agent: new Agent({ keepAlive: true }) },
        (res) => {
          let bytes = 0
          res.on('data', (chunk: Buffer) => {
            bytes += chunk.length
          })
          res.on('end', () => resolve(bytes))
          res.on('error', reject)
          // Erst nach einer Pause weiterlesen: Der Rest der Antwort liegt dann noch im Server.
          res.pause()
          setTimeout(() => res.resume(), 1000)
        },
      )
      request.on('error', reject)
    })
    await running
    const closed = app.close()
    expect(await received).toBe(body.length)
    await closed
  }, 15_000)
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
