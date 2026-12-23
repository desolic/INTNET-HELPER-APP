import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import cookie from '@fastify/cookie'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify'
import type { Config } from './config.js'
import type { Database } from './db/index.js'
import { registerSessionHook } from './lib/auth.js'
import { ApiError, registerErrorHandler } from './lib/errors.js'
import { AppEventBus } from './lib/events.js'
import { createMailer, type Mailer } from './lib/mailer.js'
import { createWebPushTransport, type PushTransport, validateVapidConfig } from './lib/push.js'
import { modules } from './modules/index.js'
import { type NotificationJobs, noJobs, startNotificationJobs } from './modules/notify/jobs.js'

declare module 'fastify' {
  interface FastifyInstance {
    config: Config
    db: Database
    mailer: Mailer
    /** null = Push nicht eingerichtet (keine VAPID-Schlüssel) */
    pushTransport: PushTransport | null
    events: AppEventBus
    notificationJobs: NotificationJobs
  }
}

/**
 * So lange dürfen Verbindungen beim Beenden noch offen bleiben. Kürzer als die 10 Sekunden, nach denen Docker einen
 * Container ohne eigene Einstellung hart beendet.
 */
const CLOSE_CONNECTIONS_AFTER_MS = 5000

export interface AppOptions {
  config: Config
  db: Database
  mailer?: Mailer
  /** Nur für Tests: eigener Push-Versand. null = kein Push. Standard: web-push mit den VAPID-Schlüsseln aus der Konfiguration. */
  pushTransport?: PushTransport | null
  /** Hintergrundarbeit für Benachrichtigungen starten. Standard: außer in Tests. */
  jobs?: boolean
  /** true = Protokoll auf die Standardausgabe. Nur für Tests: ein eigenes Ziel. */
  logger?: boolean | { write(line: string): void }
  /** Nur für Tests: Anfragegrenzen abschalten. */
  disableRateLimit?: boolean
}

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger
      ? { serializers: { req: requestForLog }, ...(opts.logger === true ? {} : { stream: opts.logger }) }
      : false,
    // Nur den genannten Proxys glauben. Mit `true` könnte jeder Aufrufer seine Adresse über X-Forwarded-For selbst
    // bestimmen und damit die Anfragegrenzen je IP-Adresse umgehen.
    trustProxy: opts.config.TRUST_PROXY,
    bodyLimit: 1024 * 1024,
  })
  app.decorate('config', opts.config)
  app.decorate('db', opts.db)
  const events = new AppEventBus()
  events.onError = (err) => app.log.error(err)
  app.decorate('events', events)
  const mailer = opts.mailer ?? createMailer(opts.config.SMTP_URL, opts.config.MAIL_FROM, (m) => app.log.info(m))
  app.decorate('mailer', mailer)
  app.decorate('pushTransport', opts.pushTransport !== undefined ? opts.pushTransport : pushTransportFrom(opts.config))
  app.decorate('notificationJobs', noJobs)
  if (opts.jobs ?? opts.config.NODE_ENV !== 'test') {
    // Erst starten, wenn alle Module geladen sind, und beim Herunterfahren sauber beenden.
    app.addHook('onReady', async () => {
      app.notificationJobs = startNotificationJobs(app)
    })
  }
  let closing = false
  app.addHook('onSend', async (_request, reply) => {
    // Fastify schließt unbenutzte Verbindungen nur einmal zu Beginn. Eine Verbindung, über die in dem Moment noch eine
    // Anfrage lief, bliebe danach offen und hielte das Beenden über eine Minute auf. Mit diesem Header schließt Node sie,
    // sobald die Antwort vollständig gesendet ist.
    if (closing) reply.header('connection', 'close')
  })
  app.addHook('preClose', async () => {
    closing = true
    // Übrig bleiben Verbindungen ohne vollständige Anfrage, Antworten, die schon vorher begonnen haben, und Anfragen,
    // deren Bearbeitung länger dauert (z. B. bei einem langsamen Mailserver). Darauf wartet der Server nicht unbegrenzt.
    const timer = setTimeout(() => app.server.closeAllConnections(), CLOSE_CONNECTIONS_AFTER_MS)
    app.server.once('close', () => clearTimeout(timer))
    timer.unref()
  })
  app.addHook('onClose', async () => {
    await app.notificationJobs.stop()
    mailer.close?.()
  })

  registerErrorHandler(app)
  // Nur JSON annehmen: Formulare fremder Seiten können kein JSON senden (Schutz vor CSRF, zusammen mit SameSite-Cookies).
  app.removeContentTypeParser('text/plain')

  const https = opts.config.PUBLIC_URL.startsWith('https://')
  if (https && !opts.mailer && !opts.config.SMTP_URL) {
    // Bei NODE_ENV=production startet der Server so gar nicht (config.ts). Fehlt im Betrieb auch NODE_ENV, bleibt als
    // Hinweis nur die https-Adresse. Kein Abbruch: Auch Tests auf echten Geräten brauchen https.
    app.log.warn(
      'SMTP_URL fehlt: Der Server verschickt KEINE E-Mails. Schicht-Infos und Passwort-Links stehen nur in diesem ' +
        'Protokoll und gelten trotzdem als verschickt. Im Betrieb SMTP_URL und NODE_ENV=production setzen.',
    )
  }
  await app.register(helmet, {
    // Ohne HTTPS (lokale Entwicklung) weder HSTS noch upgrade-insecure-requests, sonst lädt Safari/WebKit nichts.
    strictTransportSecurity: https ? { maxAge: 31536000 } : false,
    contentSecurityPolicy: {
      directives: {
        upgradeInsecureRequests: https ? [] : null,
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        mediaSrc: ["'self'", 'blob:'],
        connectSrc: ["'self'"],
        workerSrc: ["'self'", 'blob:'],
        scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
  await app.register(cookie)
  await app.register(rateLimit, {
    global: false,
    ...(opts.disableRateLimit ? { allowList: () => true } : {}),
  })

  const allowedOrigin = new URL(opts.config.PUBLIC_URL).origin
  app.addHook('onRequest', async (request, reply) => {
    // Antworten der API enthalten persönliche Daten. Auf einem geteilten Gerät sollen sie nach dem Abmelden nicht im
    // Zwischenspeicher des Browsers liegen. An dieser Stelle gilt das auch für Fehler wie 403 und 404.
    if (isApiPath(request.url)) reply.header('cache-control', 'no-store')
    // Schreibende Anfragen nur vom eigenen Origin.
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return
    const origin = request.headers.origin
    if (origin && origin !== allowedOrigin) throw new ApiError(403, 'forbidden')
  })

  await app.register(
    async (api) => {
      registerSessionHook(api)
      api.get('/health', async () => ({ ok: true }))
      for (const mod of modules) await api.register(mod)
    },
    { prefix: '/api' },
  )

  // Gebaute Web-App ausliefern (optional). Alle Pfade außerhalb von /api liefern index.html (Client-Routing).
  const webDist = opts.config.WEB_DIST_DIR ? resolve(opts.config.WEB_DIST_DIR) : ''
  const serveWeb = Boolean(webDist && existsSync(join(webDist, 'index.html')))
  if (serveWeb) {
    await app.register(fastifyStatic, {
      root: webDist,
      wildcard: false,
      setHeaders: (reply, path) => {
        // Service Worker und HTML nie zwischenspeichern, damit Updates ankommen. Gehashte Dateien dürfen lange bleiben.
        if (path.endsWith('sw.js') || path.endsWith('.html') || path.endsWith('.webmanifest')) {
          reply.header('cache-control', 'no-cache')
        } else if (path.includes(`${join('/', 'assets', '/')}`)) {
          reply.header('cache-control', 'public, max-age=31536000, immutable')
        } else if (path.includes(`${join('/', 'icons', '/')}`)) {
          // Chrome lädt das Symbol einer Mitteilung, bevor es sie anzeigt. Bei schlechtem Netz soll es dafür nicht
          // jedes Mal beim Server nachfragen, auch nicht nach Ablauf der Woche.
          reply.header('cache-control', 'public, max-age=604800, stale-while-revalidate=31536000')
        }
      },
    })
  }
  app.setNotFoundHandler((request, reply) => {
    if (serveWeb && (request.method === 'GET' || request.method === 'HEAD') && isAppRoute(request.url)) {
      return reply.header('cache-control', 'no-cache').type('text/html').sendFile('index.html')
    }
    return reply.status(404).send({ error: { code: 'not_found' } })
  })

  return app
}

/**
 * Anfrage im Protokoll: wie der Standard von Fastify, aber ohne den Abfrageteil der URL. Darin steht beim Zurücksetzen
 * des Passworts der noch gültige Link (/passwort-neu?token=…).
 */
function requestForLog(request: FastifyRequest) {
  return {
    method: request.method,
    url: request.url.split('?')[0],
    host: request.host,
    remoteAddress: request.ip,
    remotePort: request.socket?.remotePort,
  }
}

/** Web Push nur mit VAPID-Schlüsseln. Fehlerhafte Angaben fallen schon beim Start auf. */
function pushTransportFrom(config: Config): PushTransport | null {
  if (!config.VAPID_PUBLIC_KEY || !config.VAPID_PRIVATE_KEY) return null
  const vapid = {
    subject: config.VAPID_SUBJECT,
    publicKey: config.VAPID_PUBLIC_KEY,
    privateKey: config.VAPID_PRIVATE_KEY,
  }
  validateVapidConfig(vapid)
  return createWebPushTransport(vapid)
}

function isApiPath(url: string): boolean {
  return /^\/api(?:[/?]|$)/.test(url)
}

/**
 * Pfade der App bekommen index.html, damit das Routing im Browser greift. Fehlende Dateien (z. B. alte gehashte Dateien
 * nach einem Update) bekommen ein echtes 404 statt HTML, sonst scheitert der Browser mit einem falschen Inhaltstyp.
 */
function isAppRoute(url: string): boolean {
  const path = url.split('?')[0] ?? ''
  if (isApiPath(url) || path.startsWith('/assets/')) return false
  const last = path.slice(path.lastIndexOf('/') + 1)
  return !last.includes('.')
}
