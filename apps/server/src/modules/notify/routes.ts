import type { FastifyPluginAsync } from 'fastify'
import { rateLimitKeyByUser, requireUser } from '../../lib/auth.js'
import { ApiError } from '../../lib/errors.js'
import { notifyDeps } from './jobs.js'
import { deliverNow, enqueueNotification, loadShiftSnapshot } from './service.js'

/**
 * Benachrichtigungen an Helfer bei Ereignissen, die sie nicht selbst ausgelöst haben (LH-F-50, LH-F-52).
 * Was jemand selbst in der App tut (eintragen, austragen), sieht er dort sofort. Dafür gibt es keine Nachricht.
 */
const routes: FastifyPluginAsync = async (app) => {
  const enqueueFor = async (
    kind:
      | 'assignment_added'
      | 'assignment_approved'
      | 'assignment_rejected'
      | 'assignment_reopened'
      | 'assignment_cancelled',
    assignmentId: string,
    extra: { source?: 'self' | 'proposal' | 'emergency' | 'orga' } = {},
  ) => {
    const snap = await loadShiftSnapshot(app.db, assignmentId)
    if (!snap) return
    const { status: _status, checkedInAt: _checkedInAt, userId, decidedAt, ...data } = snap
    const id = await enqueueNotification(app.db, {
      userId,
      kind,
      data: { ...data, ...extra, ...(kind === 'assignment_approved' && { decidedAt }) },
      // Nach dem Zurücknehmen einer Freigabe ist die nächste eine neue Entscheidung. Das Zurücknehmen selbst meldet
      // lead/routes.ts nur einmal.
      dedupeKey: kind === 'assignment_reopened' ? undefined : [kind, assignmentId, decidedAt].filter(Boolean).join(':'),
      // Nach Schichtende ist die Nachricht überholt.
      expiresAt: snap.endsAt,
    })
    if (id) app.notificationJobs.kick()
  }

  // Eingeteilt durch Orga, Vorschlag oder Notfall (LH-F-25, LH-F-26). Nur bestätigte Einteilungen.
  app.events.on('assignment.created', async (e) => {
    if (e.source === 'self' || e.status !== 'confirmed') return
    await enqueueFor('assignment_added', e.assignmentId, { source: e.source })
  })

  // Freigabe durch die Bereichsleitung (LH-F-14).
  app.events.on('assignment.decided', async (e) => {
    await enqueueFor(e.approved ? 'assignment_approved' : 'assignment_rejected', e.assignmentId)
  })

  // Freigabe zurückgenommen. Wer die Zusage noch nicht bekommen hat, erfährt davon nichts (currentData in service.ts).
  app.events.on('assignment.reopened', (e) => enqueueFor('assignment_reopened', e.assignmentId))

  // Von jemand anderem ausgetragen (Orga oder Bereichsleitung).
  app.events.on('assignment.cancelled', async (e) => {
    if (e.byUserId === e.userId) return
    await enqueueFor('assignment_cancelled', e.assignmentId)
  })

  // Zusätzliche Grenze je IP-Adresse: E-Mail-Adressen sind nicht bestätigt, und jedes neue Konto bringt sein eigenes
  // Kontingent mit. Ohne diese Grenze ließen sich laufend Mails an fremde Adressen auslösen. Sie ist weit genug für
  // viele Helfer im selben WLAN.
  const perIp = app.createRateLimit({ max: 60, timeWindow: '10 minutes' })

  // Test-Benachrichtigung aus dem Profil: zeigt, ob Push ankommt, und sonst, ob die E-Mail ankommt.
  app.post(
    '/me/notifications/test',
    { config: { rateLimit: { max: 3, timeWindow: '10 minutes', keyGenerator: rateLimitKeyByUser } } },
    async (request) => {
      const user = requireUser(request)
      const limit = await perIp(request)
      if (!limit.isAllowed && limit.isExceeded) throw new ApiError(429, 'rate_limited')
      const id = await enqueueNotification(app.db, {
        userId: user.id,
        kind: 'test',
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      })
      if (!id) throw new ApiError(409, 'conflict')
      const result = await deliverNow(notifyDeps(app), id)
      return {
        push: result?.push ?? null,
        email: result?.email ?? 'retry',
      }
    },
  )
}

export default routes
