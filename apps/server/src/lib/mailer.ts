import nodemailer from 'nodemailer'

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
 * die Mail trotzdem angenommen haben. Der nächste Versuch schickt sie dann ein zweites Mal. Das wird hingenommen.
 * Gleichnamige Parameter in SMTP_URL (z. B. `?socketTimeout=120000`) haben Vorrang vor diesen Werten.
 */
export const SMTP_TIMEOUTS = { connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 60_000 }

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
  return {
    async send(mail) {
      await transport.sendMail({ from, ...mail })
    },
    close() {
      transport.close()
    },
  }
}

/**
 * Hat der Mailserver die Mail endgültig abgelehnt? Nodemailer setzt `permanent` bei jeder SMTP-Antwort:
 * true bei 5xx außer 503, sonst false. Ohne SMTP-Antwort (z. B. Verbindungsfehler) fehlt das Feld,
 * dann lohnt ein späterer Versuch.
 */
export function isPermanentMailError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { permanent?: unknown }).permanent === true
}

/** Sammelt Mails im Speicher, für Tests. Mit `failNext` lassen sich Fehler des Mailservers nachstellen. */
export function createMemoryMailer(): Mailer & { sent: Mail[]; failNext: (...errors: unknown[]) => void } {
  const sent: Mail[] = []
  const failures: unknown[] = []
  return {
    sent,
    failNext(...errors) {
      failures.push(...errors)
    },
    async send(mail) {
      if (failures.length) throw failures.shift()
      sent.push(mail)
    },
  }
}
