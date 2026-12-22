import { createServer, type Server, type Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { createMailer, isPermanentMailError, SMTP_TIMEOUTS } from '../src/lib/mailer.js'

let server: Server | undefined
const sockets: Socket[] = []

/** Ein Mailserver, der Verbindungen annimmt und danach schweigt. Gibt seine Adresse als SMTP-URL zurück. */
async function silentSmtpServer(): Promise<string> {
  const s = createServer((socket) => {
    sockets.push(socket)
  })
  server = s
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve))
  const address = s.address()
  if (address === null || typeof address === 'string') throw new Error('Kein Port')
  return `smtp://127.0.0.1:${address.port}`
}

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy()
  const s = server
  server = undefined
  if (s) await new Promise((resolve) => s.close(resolve))
})

describe('Mailversand', () => {
  it('gibt bei einem Mailserver, der nicht antwortet, nach dem Zeitlimit auf und meldet das als vorübergehend', async () => {
    const url = await silentSmtpServer()
    const mailer = createMailer(url, 'Test <test@example.org>', () => {}, {
      connectionTimeout: 300,
      greetingTimeout: 300,
      socketTimeout: 300,
    })
    const started = Date.now()
    const error = await mailer.send({ to: 'a@example.org', subject: 'S', text: 'T' }).then(
      () => null,
      (err: unknown) => err,
    )
    mailer.close?.()
    expect(error).toBeInstanceOf(Error)
    // Kein endgültiger Fehler: Die Zustellung versucht es später erneut.
    expect(isPermanentMailError(error)).toBe(false)
    expect(Date.now() - started).toBeLessThan(5000)
  })

  it('begrenzt Verbindungsaufbau, Begrüßung und Leerlauf deutlich unter der Sperrfrist von 5 Minuten', () => {
    expect(SMTP_TIMEOUTS).toEqual({ connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 60_000 })
  })

  it('übernimmt Zeitlimits aus Parametern der SMTP-Adresse vor den Standardwerten', async () => {
    const url = await silentSmtpServer()
    // Die Standardwerte würden hier 15 Sekunden warten, der Parameter in der Adresse hat Vorrang.
    const mailer = createMailer(`${url}?greetingTimeout=200`, 'Test <test@example.org>', () => {})
    const started = Date.now()
    await expect(mailer.send({ to: 'a@example.org', subject: 'S', text: 'T' })).rejects.toThrow()
    mailer.close?.()
    expect(Date.now() - started).toBeLessThan(5000)
  })
})
