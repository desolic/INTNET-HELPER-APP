import { createServer, type Server, type Socket } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMailer, isPermanentMailError, SMTP_TIMEOUTS, UnconfirmedMailError } from '../src/lib/mailer.js'

let server: Server | undefined
const sockets: Socket[] = []

/** Startet einen Mailserver auf einem freien Port und gibt seine Adresse zurück. */
async function listen(onConnection: (socket: Socket) => void): Promise<string> {
  const s = createServer((socket) => {
    sockets.push(socket)
    // Bricht nodemailer die Verbindung ab, ist das hier kein Fehler.
    socket.on('error', () => {})
    onConnection(socket)
  })
  server = s
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve))
  const address = s.address()
  if (address === null || typeof address === 'string') throw new Error('Kein Port')
  return `127.0.0.1:${address.port}`
}

/** Ein Mailserver, der Verbindungen annimmt und danach schweigt. Gibt seine Adresse als SMTP-URL zurück. */
async function silentSmtpServer(): Promise<string> {
  return `smtp://${await listen(() => {})}`
}

type Step = 'greeting' | 'ehlo' | 'auth' | 'mail' | 'rcpt' | 'data' | 'message'

/** Ein Mailserver, der alles annimmt, außer den angegebenen Schritten. null = an dieser Stelle schweigen. */
async function smtpServer(replies: Partial<Record<Step, string | null>>): Promise<string> {
  const defaults: Record<Step, string> = {
    greeting: '220 mail.example.org ESMTP',
    ehlo: '250-mail.example.org\r\n250 AUTH PLAIN',
    auth: '235 2.7.0 ok',
    mail: '250 2.1.0 ok',
    rcpt: '250 2.1.5 ok',
    data: '354 go ahead',
    message: '250 2.0.0 queued',
  }
  const host = await listen((socket) => {
    const reply = (step: Step) => {
      const text = replies[step] === undefined ? defaults[step] : replies[step]
      if (text !== null) socket.write(`${text}\r\n`)
    }
    let inMessage = false
    let buffer = ''
    socket.on('data', (chunk) => {
      buffer += chunk.toString()
      const lines = buffer.split('\r\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const step = /^(ehlo|auth|mail|rcpt|data)/i.exec(line)?.[1]?.toLowerCase() as Step | undefined
        if (inMessage) {
          if (line !== '.') continue
          inMessage = false
          reply('message')
        } else if (step) {
          inMessage = step === 'data'
          reply(step)
        } else socket.write('250 ok\r\n')
      }
    })
    reply('greeting')
  })
  return `smtp://user:pass@${host}`
}

const SHORT = { connectionTimeout: 300, greetingTimeout: 300, socketTimeout: 300 }

/** Verschickt eine Mail und gibt den Fehler zurück, null = angenommen. */
async function sendVia(url: string, timeouts?: typeof SMTP_TIMEOUTS): Promise<unknown> {
  const mailer = createMailer(url, 'Test <test@example.org>', () => {}, timeouts)
  const error = await mailer.send({ to: 'a@example.org', subject: 'S', text: 'T' }).then(
    () => null,
    (err: unknown) => err,
  )
  mailer.close?.()
  return error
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
    const started = Date.now()
    const error = await sendVia(url, SHORT)
    expect(error).toBeInstanceOf(Error)
    // Kein endgültiger Fehler: Die Zustellung versucht es später erneut.
    expect(isPermanentMailError(error)).toBe(false)
    expect(Date.now() - started).toBeLessThan(5000)
  })

  it.each<[string, Step]>([
    ['nach der Begrüßung', 'ehlo'],
    ['nach dem Ende der Nachricht', 'message'],
  ])('gibt nach dem Zeitlimit auf, wenn der Mailserver erst %s verstummt', async (_when, step) => {
    // Hier greift nur die Grenze für den Leerlauf. Ohne sie wartet nodemailer 10 Minuten.
    const url = await smtpServer({ [step]: null })
    const hanging = new Promise((resolve) => setTimeout(() => resolve('hängt'), 3000))
    const error = await Promise.race([sendVia(url, SHORT), hanging])
    expect(error).toBeInstanceOf(Error)
    expect(isPermanentMailError(error)).toBe(false)
  })

  it.each<[string, Partial<Record<Step, string | null>>, boolean]>([
    ['schweigt nach der Begrüßung', { ehlo: null }, false],
    ['schweigt nach DATA', { data: null }, false],
    ['schweigt nach dem Ende der Nachricht', { message: null }, true],
    ['lehnt den Inhalt vorübergehend ab', { message: '451 4.3.0 try again later' }, false],
    ['lehnt den Inhalt endgültig ab', { message: '554 5.7.1 rejected as spam' }, false],
  ])('erkennt, ob die Mail trotz Fehler angekommen sein kann: Mailserver %s', async (_name, replies, unconfirmed) => {
    const error = await sendVia(await smtpServer(replies), SHORT)
    expect(error).toBeInstanceOf(Error)
    expect(error instanceof UnconfirmedMailError).toBe(unconfirmed)
  })

  it('wertet auch eine Verbindung, die nach dem Ende der Nachricht abbricht, als vielleicht angekommen', async () => {
    const url = await smtpServer({ message: null })
    const sending = sendVia(url)
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    // Der Testserver schweigt nach der Nachricht. Sobald sie da ist, bricht er die Verbindung ab.
    await new Promise((resolve) => setTimeout(resolve, 300))
    sockets[0]?.resetAndDestroy()
    const error = await sending
    expect(error).toBeInstanceOf(UnconfirmedMailError)
    expect(isPermanentMailError(error)).toBe(false)
  })

  it('verschickt über einen Mailserver, der alles annimmt', async () => {
    expect(await sendVia(await smtpServer({}))).toBeNull()
  })

  it.each<[string, Partial<Record<Step, string>>, boolean]>([
    ['Empfänger unbekannt', { rcpt: '550 5.1.1 user unknown' }, true],
    ['Inhalt abgelehnt', { message: '554 5.7.1 rejected as spam' }, true],
    ['Empfänger vorübergehend abgelehnt', { rcpt: '451 4.7.1 greylisted' }, false],
    // Diese Fehler treffen jede Mail, bis jemand die Einrichtung korrigiert. Die einzelne Mail ist deshalb nicht verloren.
    ['Anmeldung abgelehnt', { auth: '535 5.7.8 authentication failed' }, false],
    ['Absender abgelehnt', { mail: '550 5.7.1 sender not allowed' }, false],
    ['Verbindung abgelehnt', { greeting: '554 5.7.1 no service for this address' }, false],
  ])('wertet „%s“ richtig als endgültig oder vorübergehend', async (_name, replies, permanent) => {
    const error = await sendVia(await smtpServer(replies))
    expect(error).toBeInstanceOf(Error)
    expect(isPermanentMailError(error)).toBe(permanent)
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
