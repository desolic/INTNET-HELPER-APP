import { isIP } from 'node:net'
import { z } from 'zod'
import { DEFAULT_PUSH_HOSTS } from './lib/push.js'

const PROXY_RANGE_NAMES = ['loopback', 'linklocal', 'uniquelocal']

/** Ein Eintrag für TRUST_PROXY: ein Bereichsname, eine IP-Adresse oder ein Netz in CIDR-Schreibweise. */
function isProxyEntry(entry: string): boolean {
  if (PROXY_RANGE_NAMES.includes(entry)) return true
  const [address = '', prefix, ...rest] = entry.split('/')
  const version = isIP(address)
  if (!version || rest.length) return false
  if (prefix === undefined) return true
  return /^\d{1,3}$/.test(prefix) && Number(prefix) >= 1 && Number(prefix) <= (version === 4 ? 32 : 128)
}

const fields = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1),
  PUBLIC_URL: z.url().default('http://localhost:5173'),
  PORT: z.coerce.number().int().default(3000),
  HOST: z.string().default('127.0.0.1'),
  /**
   * Vorgeschaltete Proxys, deren Kopfzeilen X-Forwarded-* der Server glaubt, durch Komma getrennt: IP-Adressen, Netze
   * in CIDR-Schreibweise oder die Bereichsnamen loopback, linklocal und uniquelocal (Fastify 5 reicht die Liste an
   * proxy-addr weiter). Aus diesen Kopfzeilen stammt die Adresse des Aufrufers für die Anfragegrenzen. Wer hier zu viel
   * einträgt, lässt Aufrufer ihre Adresse fälschen. Standard: nur Proxys auf demselben Rechner.
   */
  TRUST_PROXY: z
    .string()
    .optional()
    .default('')
    .transform((v) => {
      const list = v
        .split(',')
        .map((entry) => entry.trim().toLowerCase())
        .filter(Boolean)
      return list.length ? list : ['loopback']
    })
    .refine((list) => list.every(isProxyEntry), {
      message: 'erwartet IP-Adressen, Netze wie 172.18.0.0/16 oder loopback, linklocal, uniquelocal',
    }),
  SMTP_URL: z.string().optional().default(''),
  MAIL_FROM: z.string().default('Römersee Open Air <helfer@example.org>'),
  /** Erinnerung so viele Minuten vor Schichtbeginn (LH-F-50). 0 schaltet die Erinnerung ab. */
  SHIFT_REMINDER_MINUTES: z.coerce.number().int().min(0).max(2880).default(120),
  /** So viele Minuten vor Schichtbeginn geht der Check-in frühestens. Vorschlag, mit dem Verein abzustimmen. */
  CHECKIN_EARLY_MINUTES: z.coerce.number().int().min(0).max(240).default(60),
  /**
   * So viele Minuten nach Schichtbeginn gilt als fehlend, wer nicht eingecheckt ist (Wert X in LH-F-31). Vorschlag, mit
   * dem Verein abzustimmen.
   */
  CHECKIN_TOLERANCE_MINUTES: z.coerce.number().int().min(0).max(120).default(10),
  VAPID_PUBLIC_KEY: z.string().optional().default(''),
  VAPID_PRIVATE_KEY: z.string().optional().default(''),
  VAPID_SUBJECT: z.string().optional().default('mailto:helfer@example.org'),
  /**
   * So viele Minuten hat ein Gerät, um eine Push-Nachricht zu bestätigen. Ohne Bestätigung geht sie per E-Mail raus
   * (LH-F-52). Vorschlag, mit dem Verein abzustimmen.
   */
  PUSH_ACK_MINUTES: z.coerce.number().int().min(1).max(120).default(10),
  /** Erlaubte Push-Dienste, durch Komma getrennt. Punkt am Anfang = alle Unterdomains. Standard siehe lib/push.ts. */
  PUSH_ENDPOINT_HOSTS: z
    .string()
    .optional()
    .default('')
    .transform((v) => {
      const list = v
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean)
      return list.length ? list : [...DEFAULT_PUSH_HOSTS]
    }),
  WEB_DIST_DIR: z.string().optional().default(''),
  UPLOAD_DIR: z.string().default('./uploads'),
})

// Ohne SMTP_URL landen Mails nur im Protokoll und gelten trotzdem als verschickt (lib/mailer.ts). Im Betrieb fiele das
// erst auf, wenn Schicht-Infos fehlen.
const schema = fields
  .refine((c) => c.NODE_ENV !== 'production' || c.SMTP_URL !== '', {
    path: ['SMTP_URL'],
    message: 'fehlt. Bei NODE_ENV=production ist die Angabe Pflicht, sonst verschickt der Server keine E-Mails.',
  })
  // Mit nur einem der beiden Schlüssel liefe der Server ohne Push, und niemand bemerkte es.
  .refine((c) => (c.VAPID_PUBLIC_KEY === '') === (c.VAPID_PRIVATE_KEY === ''), {
    path: ['VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY'],
    message: 'Es ist nur einer der beiden Schlüssel gesetzt. Web Push braucht beide, ohne Push bleiben beide leer.',
  })

export type Config = z.infer<typeof schema>

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env)
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n')
    throw new Error(`Ungültige Konfiguration:\n${issues}`)
  }
  return parsed.data
}
