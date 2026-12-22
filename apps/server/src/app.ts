import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import cookie from '@fastify/cookie'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyInstance } from 'fastify'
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

export interface AppOptions {
  config: Config
  db: Database
  mailer?: Mailer
  /** Nur für Tests: eigener Push-Versand. null = kein Push. Standard: web-push mit den VAPID-Schlüsseln aus der Konfiguration. */
  pushTransport?: PushTransport | null
  /** Hintergrundarbeit für Benachrichtigungen starten. Standard: außer in Tests. */
  jobs?: boolean
  logger?: boolean
  /** Nur für Tests: Anfragegrenzen abschalten. */
  disableRateLimit?: boolean
}

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? false,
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
  app.addHook('onClose', async () => {
    await app.notificationJobs.stop()
    mailer.close?.()
  })

  registerErrorHandler(app)
  // Nur JSON annehmen: Formulare fremder Seiten können kein JSON senden (Schutz vor CSRF, zusammen mit SameSite-Cookies).
  app.removeContentTypeParser('text/plain')

  const https = opts.config.PUBLIC_URL.startsWith('https://')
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

  // Schreibende Anfragen nur vom eigenen Origin.
  const allowedOrigin = new URL(opts.config.PUBLIC_URL).origin
  app.addHook('onRequest', async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return
    const origin = request.headers.origin
    if (origin && origin !== allowedOrigin) throw new ApiError(403, 'forbidden')
  })

  registerSessionHook(app)

  await app.register(
    async (api) => {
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

/**
 * Pfade der App bekommen index.html, damit das Routing im Browser greift. Fehlende Dateien (z. B. alte gehashte Dateien
 * nach einem Update) bekommen ein echtes 404 statt HTML, sonst scheitert der Browser mit einem falschen Inhaltstyp.
 */
function isAppRoute(url: string): boolean {
  const path = url.split('?')[0] ?? ''
  if (path.startsWith('/api/') || path === '/api' || path.startsWith('/assets/')) return false
  const last = path.slice(path.lastIndexOf('/') + 1)
  return !last.includes('.')
}
