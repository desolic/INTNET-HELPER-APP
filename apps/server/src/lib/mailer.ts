import { PassThrough } from 'node:stream'
import nodemailer, { type SendMailOptions } from 'nodemailer'

export interface Mail {
  to: string
  subject: string
  text: string
  /** Zusätzliche Kopfzeilen, z. B. Auto-Submitted für automatisch erzeugte Mails (RFC 3834) */
  headers?: Record<string, string>
}

export interface Mailer {
  send(mail: Mail): Promise<void>
  close?(): void
}

/** Kopfzeile für Mails, die die App selbst erzeugt. Sie hält Abwesenheitsnotizen davon ab, zu antworten (RFC 3834). */
export const AUTO_GENERATED = { 'Auto-Submitted': 'auto-generated' } as const

/**
 * Zeitlimits für SMTP in Millisekunden: Verbindungsaufbau, Begrüßung des Servers und Leerlauf der Verbindung.
 *
 * Ohne Angabe wartet nodemailer bis zu 2 Minuten auf die Verbindung, 30 Sekunden auf die Begrüßung und 10 Minuten
 * bei Leerlauf. Die 10 Minuten folgen RFC 5321 (Abschnitt 4.5.3.2, „DATA Termination: 10 Minutes“). Die Zustellung
 * läuft aber Zeile für Zeile (notify/service.ts): Solange eine Mail hängt, wartet jede weitere Benachrichtigung, auch
 * der Push für eine Notfall-Einteilung, und das länger als die Sperrfrist einer Zeile. Deshalb gelten hier kürzere
 * Grenzen.
 * Der Preis: Bricht die Verbindung nach dem Ende der Nachricht (DATA) ab, bevor der Server geantwortet hat, kann er
 * die Mail trotzdem angenommen haben. Der nächste Versuch schickt sie dann noch einmal. Damit eine Störung dieser Art
 * nicht stundenlang dieselbe Mail auslöst, meldet createMailer sie als UnconfirmedMailError, und die Zustellung gibt
 * nach wenigen Versuchen auf.
 * Gleichnamige Parameter in SMTP_URL (z. B. `?socketTimeout=120000`) haben Vorrang vor diesen Werten.
 */
export const SMTP_TIMEOUTS = { connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 60_000 }

/**
 * Die Mail ist ganz übertragen, aber der Mailserver hat die Annahme weder bestätigt noch abgelehnt: Er schweigt, oder die
 * Verbindung ist abgebrochen. Vielleicht ist die Mail also schon angekommen. Die Meldung unterscheidet sich absichtlich
 * von der eines Mailservers, der gar nicht erreichbar ist (notify/service.ts vergleicht sie).
 */
export class UnconfirmedMailError extends Error {
  constructor(cause: unknown) {
    super(`Keine Antwort nach der Übertragung: ${cause instanceof Error ? cause.message : String(cause)}`)
  }
}

/** Ohne SMTP_URL werden Mails nur protokolliert (Entwicklung). */
export function createMailer(
  smtpUrl: string,
  from: string,
  log: (msg: string) => void,
  timeouts: typeof SMTP_TIMEOUTS = SMTP_TIMEOUTS,
): Mailer {
  if (!smtpUrl) {
    return {
      async send(mail) {
        log(`[Mail an ${mail.to}] ${mail.subject}\n${mail.text}`)
      },
    }
  }
  const transport = nodemailer.createTransport({ url: smtpUrl, ...timeouts })
  // Nodemailer meldet einen Abbruch vor und nach der Übertragung mit demselben Fehler. Der Mailserver liest den Inhalt
  // aber erst nach seiner Freigabe (354). Am Ende dieses Datenstroms steht also fest, dass er die ganze Mail haben kann.
  const transferred = new WeakSet<object>()
  transport.use('stream', (message, done) => {
    message.message.processFunc((content) => {
      const watched = new PassThrough()
      watched.on('end', () => transferred.add((message.data as { mail: Mail }).mail))
      content.on('error', (err) => watched.destroy(err))
      return content.pipe(watched)
    })
    done()
  })
  return {
    async send(mail) {
      try {
        // `mail` als eigene Angabe, damit der Datenstrom oben zuzuordnen ist. Nodemailer beachtet sie nicht.
        await transport.sendMail({ from, ...mail, mail } as SendMailOptions)
      } catch (err) {
        const answered = (err as { responseCode?: unknown } | null)?.responseCode !== undefined
        throw transferred.has(mail) && !answered ? new UnconfirmedMailError(err) : err
      }
    },
    close() {
      transport.close()
    },
  }
}

/**
 * Hat der Mailserver diese eine Mail endgültig abgelehnt? Nodemailer setzt `permanent` bei jeder SMTP-Antwort:
 * true bei 5xx außer 503, sonst false. Ohne SMTP-Antwort (z. B. Verbindungsfehler) fehlt das Feld.
 *
 * Nur die Antworten auf RCPT TO und DATA betreffen Empfänger oder Inhalt. Eine Ablehnung davor (Begrüßung, Anmeldung,
 * MAIL FROM) liegt an der Einrichtung oder am Mailserver und trifft jede Mail, etwa nach einer Passwortänderung am
 * Postfach. Dann lohnt ein späterer Versuch.
 * Lücke: Manche Mailserver prüfen den Absender erst bei RCPT TO (Postfix standardmäßig, `smtpd_delay_reject`). Dort
 * gilt auch eine abgelehnte Absenderadresse als endgültig.
 */
export function isPermanentMailError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false
  const { permanent, command } = err as { permanent?: unknown; command?: unknown }
  return permanent === true && (command === 'RCPT TO' || command === 'DATA')
}

/** Fehlertext für das Protokoll. Mailserver nennen in ihrer Antwort oft den Empfänger, der gehört dort nicht hin. */
export function withoutAddresses(message: string): string {
  return message.replace(/[^\s<>()[\]"',;:=]+@[^\s<>()[\]"',;:=]+/g, '[Adresse]')
}

/** Sammelt Mails im Speicher, für Tests. Mit `failNext` lassen sich Fehler des Mailservers nachstellen. */
export function createMemoryMailer(): Mailer & {
  sent: Mail[]
  failNext: (...errors: unknown[]) => void
  reset: () => void
} {
  const sent: Mail[] = []
  const failures: unknown[] = []
  return {
    sent,
    failNext(...errors) {
      failures.push(...errors)
    },
    reset() {
      sent.length = 0
      failures.length = 0
    },
    async send(mail) {
      if (failures.length) throw failures.shift()
      sent.push(mail)
    },
  }
}
