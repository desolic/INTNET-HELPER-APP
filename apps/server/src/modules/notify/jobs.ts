import type { FastifyInstance } from 'fastify'
import { deleteOldScans } from '../lead/queries.js'
import { markMissedDeliveries } from '../push/service.js'
import { deleteOldNotifications, type NotifyDeps, processDueNotifications, scheduleShiftReminders } from './service.js'

export interface NotificationJobs {
  /** Bald zustellen, z. B. direkt nach einem Ereignis, statt bis zum nächsten Takt zu warten. */
  kick(): void
  stop(): Promise<void>
}

/** Ohne Hintergrundarbeit (Tests): Zustellung nur auf ausdrücklichen Aufruf. */
export const noJobs: NotificationJobs = { kick() {}, async stop() {} }

export function notifyDeps(app: FastifyInstance): NotifyDeps {
  return {
    db: app.db,
    mailer: app.mailer,
    push: {
      db: app.db,
      transport: app.pushTransport,
      publicUrl: app.config.PUBLIC_URL,
      log: (msg, err) => app.log.warn({ err }, msg),
    },
    ackMinutes: app.config.PUSH_ACK_MINUTES,
    publicUrl: app.config.PUBLIC_URL,
    log: (msg, err) => app.log.error({ err }, msg),
  }
}

/**
 * Hintergrundarbeit im Server-Prozess: alle 15 Sekunden unbestätigte Push-Zustellungen nach Fristablauf zählen und
 * fällige Benachrichtigungen zustellen, jede Minute Erinnerungen planen, einmal pro Stunde alte Benachrichtigungen und
 * Scans löschen.
 * Läuft ein Durchgang noch, wird kein zweiter gestartet. Die Zustellung läuft Zeile für Zeile, neue
 * Notfall-Einteilungen zuerst (Reihenfolge siehe claimNext()): Eine solche wartet nur auf die Benachrichtigung, die
 * gerade zugestellt wird, und auf Notfall-Einteilungen vor ihr.
 * Ein Durchgang übernimmt höchstens `passMs` lang neue Zeilen. Danach beginnt gleich der nächste, wieder mit der
 * Planung. So kommen neue Erinnerungen auch dann an die Reihe, wenn der Mailserver hängt und sich Mails stauen.
 */
export function startNotificationJobs(
  app: FastifyInstance,
  options: { tickMs?: number; scheduleEveryMs?: number; cleanupEveryMs?: number; passMs?: number } = {},
): NotificationJobs {
  const tickMs = options.tickMs ?? 15_000
  const scheduleEveryMs = options.scheduleEveryMs ?? 60_000
  const cleanupEveryMs = options.cleanupEveryMs ?? 3_600_000
  let lastSchedule = 0
  let lastCleanup = 0
  let running: Promise<void> | null = null
  let again = false
  let stopped = false

  const pass = async () => {
    const deps = notifyDeps(app)
    const now = Date.now()
    if (now - lastSchedule >= scheduleEveryMs) {
      lastSchedule = now
      await scheduleShiftReminders(app.db, app.config.SHIFT_REMINDER_MINUTES)
    }
    if (now - lastCleanup >= cleanupEveryMs) {
      lastCleanup = now
      await deleteOldNotifications(app.db)
      await deleteOldScans(app.db)
    }
    await markMissedDeliveries(app.db)
    const handled = await processDueNotifications(deps, { maxMs: options.passMs, shouldStop: () => stopped })
    // Vielleicht ist noch mehr fällig: gleich weiter statt erst beim nächsten Takt. War nichts fällig, wartet der
    // nächste Durchgang auf den Takt, sonst liefe die Schleife ohne Pause.
    if (handled > 0) again = true
  }

  const run = () => {
    if (stopped) return
    if (running) {
      again = true
      return
    }
    running = pass()
      .catch((err) => app.log.error({ err }, 'Benachrichtigungen: Durchgang gescheitert'))
      .finally(() => {
        running = null
        if (again && !stopped) {
          again = false
          run()
        }
      })
  }

  const timer = setInterval(run, tickMs)
  timer.unref()
  setImmediate(run)

  return {
    kick() {
      setImmediate(run)
    },
    // Wartet nur auf die Benachrichtigung, die gerade zugestellt wird. Die übrigen stellt der nächste Prozess zu.
    async stop() {
      stopped = true
      clearInterval(timer)
      await running
    },
  }
}
