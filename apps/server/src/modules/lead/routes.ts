import { randomUUID } from 'node:crypto'
import {
  attendanceSchema,
  decisionSchema,
  HELPER_QR_PATTERN,
  HELPER_QR_PREFIX,
  type ScanType,
  scanSchema,
} from '@roa/shared'
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import type { Database } from '../../db/index.js'
import { rateLimitKeyByUser, requireLeadOf, requireUser } from '../../lib/auth.js'
import { ApiError, notFound, unauthorized } from '../../lib/errors.js'
import { requireActiveFestival } from '../../lib/festival.js'
import { intParam, parse, uuidParam } from '../../lib/validate.js'
import {
  type Attendance,
  type AttendanceUpdate,
  checkInOpensAt,
  planManual,
  planScan,
  scanTarget,
} from './attendance.js'
import { saveEntry, undoEntry } from './entries.js'
import { type LockedAttendance, listAreaShifts, lockAttendance } from './queries.js'

/** Ansicht der Bereichsleitung (LH-F-80 bis LH-F-82). Zugriff nur auf eigene Bereiche, die Orga auf alle. */
const routes: FastifyPluginAsync = async (app) => {
  const early = app.config.CHECKIN_EARLY_MINUTES

  /** Bereich im aktiven Festivaljahr, auf den die Person zugreifen darf */
  async function requireArea(request: FastifyRequest, areaId: number) {
    requireLeadOf(request, areaId)
    const festival = await requireActiveFestival(app.db)
    const area = await app.db
      .selectFrom('area')
      .select(['id', 'name'])
      .where('id', '=', areaId)
      .where('festival_id', '=', festival.id)
      .executeTakeFirst()
    if (!area) throw notFound()
    return area
  }

  /** Einteilung in einem Bereich, auf den die Person zugreifen darf */
  async function requireAssignment(request: FastifyRequest) {
    requireUser(request)
    const id = uuidParam((request.params as { id: string }).id)
    const row = await app.db
      .selectFrom('shift_assignment as x')
      .innerJoin('shift as s', 's.id', 'x.shift_id')
      .select(['x.id', 'x.user_id as userId', 's.area_id as areaId'])
      .where('x.id', '=', id)
      .executeTakeFirst()
    if (!row) throw notFound()
    await requireArea(request, row.areaId)
    return row
  }

  // Übersicht: Schichten des Bereichs mit eingeteilten Personen, Telefonnummern und Check-ins (LH-F-80).
  app.get('/lead/areas/:id', async (request) => {
    const area = await requireArea(request, intParam((request.params as { id: string }).id))
    return {
      area,
      // Uhr des Servers: „läuft gerade“ und „fehlt“ dürfen nicht von der Uhr des Handys abhängen.
      now: new Date().toISOString(),
      toleranceMinutes: app.config.CHECKIN_TOLERANCE_MINUTES,
      shifts: await listAreaShifts(app.db, area.id, early),
    }
  })

  // Eintragung freigeben oder ablehnen (LH-F-14), auch noch nach der Schicht, damit sich vergessene Freigaben nachtragen
  // lassen. Die Person bekommt bis zum Schichtende eine Nachricht (notify/routes.ts). Eine Freigabe lässt sich vor dem
  // Check-in zurücknehmen, etwa wenn die falsche Person angetippt wurde. Danach steht die Entscheidung wieder aus. Kam
  // die Antwort nicht an oder war jemand anders schneller, gilt dieselbe Entscheidung beim zweiten Mal als erledigt.
  app.post('/lead/assignments/:id/decision', async (request, reply) => {
    const user = requireUser(request)
    const { approve } = parse(decisionSchema, request.body)
    const { id } = await requireAssignment(request)
    const now = new Date().toISOString()
    const update = app.db.updateTable('shift_assignment').where('id', '=', id).returning(['id', 'shift_id', 'user_id'])
    const current = () =>
      app.db.selectFrom('shift_assignment').select(['status', 'checked_in_at']).where('id', '=', id).executeTakeFirst()
    if (approve === null) {
      const row = await update
        .set({ status: 'pending_approval', decided_at: null, decided_by: null, updated_at: now })
        .where('status', '=', 'confirmed')
        .where('decided_at', 'is not', null)
        .where('checked_in_at', 'is', null)
        .executeTakeFirst()
      if (row) {
        app.events.emit('assignment.reopened', { assignmentId: row.id, shiftId: row.shift_id, userId: row.user_id })
      } else {
        const now = await current()
        if (now?.status !== 'pending_approval')
          throw new ApiError(409, now?.status === 'confirmed' && now.checked_in_at ? 'newer_entry' : 'already_decided')
      }
      return reply.status(204).send()
    }
    const row = await update
      .set({
        status: approve ? 'confirmed' : 'cancelled',
        decided_at: now,
        decided_by: user.id,
        updated_at: now,
        ...(approve ? {} : { cancelled_at: now, cancelled_by: user.id }),
      })
      .where('status', '=', 'pending_approval')
      .executeTakeFirst()
    if (!row) {
      if (approve && (await current())?.status === 'confirmed') return reply.status(204).send()
      throw new ApiError(409, 'already_decided')
    }
    app.events.emit('assignment.decided', {
      assignmentId: row.id,
      shiftId: row.shift_id,
      userId: row.user_id,
      approved: approve,
    })
    return reply.status(204).send()
  })

  // Check-in oder Schichtende von Hand, z. B. wenn das Handy leer ist (LH-F-30, LH-F-40). Beides lässt sich zurücknehmen.
  app.post('/lead/assignments/:id/attendance', async (request, reply) => {
    const user = requireUser(request)
    const { type, undo } = parse(attendanceSchema, request.body)
    const { id, userId, areaId } = await requireAssignment(request)
    await app.db.transaction().execute(async (trx) => {
      const list = await lockAttendance(trx, userId, areaId)
      const target = list.find((a) => a.id === id)
      if (!target) throw notFound()
      if (undo) return undoEntry(trx, type, target, list)
      if (target.status !== 'confirmed') throw new ApiError(409, 'assignment_not_approved')
      const now = Date.now()
      const own = confirmed(list)
      const opens = type === 'check_in' ? checkInOpensAt(own, target, early) : Date.parse(target.startsAt)
      if (now < opens) throw new ApiError(409, 'too_early')
      const plan = planManual(type, own, target, now)
      if ('updates' in plan) {
        await saveEntry(trx, { clientId: randomUUID(), type, at: now, by: user.id }, target, plan.updates, list)
      }
    })
    return reply.status(204).send()
  })

  // QR-Code gescannt (LH-F-30, LH-F-40). Welche Schicht gemeint ist und ob die Person kommt oder geht, entscheidet
  // attendance.ts.
  app.post(
    '/lead/scan',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute', keyGenerator: rateLimitKeyByUser } } },
    async (request) => {
      const user = requireUser(request)
      const input = parse(scanSchema, request.body)
      if (input.accountId !== user.id) throw unauthorized()
      const area = await requireArea(request, input.areaId)
      const at = Date.now() - input.ageSeconds * 1000
      // Vor der Abfrage prüfen: Mit manchen Zeichen, die in einem fremden QR-Code stehen können, scheiterte sie.
      if (!HELPER_QR_PATTERN.test(input.qrPayload)) throw new ApiError(404, 'qr_unknown')
      const person = await app.db
        .selectFrom('app_user')
        .select(['id', 'display_name as displayName'])
        .where('qr_token', '=', input.qrPayload.slice(HELPER_QR_PREFIX.length))
        .executeTakeFirst()
      if (!person) throw new ApiError(404, 'qr_unknown')

      return app.db.transaction().execute(async (trx) => {
        const list = await lockAttendance(trx, person.id, area.id)

        // Schon verarbeitet: Die Antwort kam beim ersten Mal nicht an. Erst nach dem Sperren prüfen, damit auch zwei
        // gleichzeitige Anfragen nur einmal zählen.
        const seen = await trx
          .selectFrom('scan_event')
          .select(['assignment_id', 'type'])
          .where('client_id', '=', input.clientId)
          .executeTakeFirst()
        const before = seen && list.find((a) => a.id === seen.assignment_id)
        if (before) {
          // Vielleicht wurde der Eintrag inzwischen zurückgenommen.
          const stands = seen.type === 'check_in' ? before.checkedInAt : before.checkedOutAt
          return scanAnswer(person.displayName, before, stands ? (seen.type as ScanType) : null)
        }

        const { displayName } = person
        const refuse = (code: 'assignment_not_approved' | 'not_checked_in', { id, startsAt, endsAt }: Attendance) =>
          new ApiError(409, code, { displayName, assignmentId: id, startsAt, endsAt })
        // Zuerst nur bestätigte Schichten, sonst verdeckt eine offene Freigabe für die nächste das Ende der laufenden.
        const own = confirmed(list)
        const target = scanTarget(own, at, early)
        const plan = target && planScan(own, target, at)
        const meant = seen ? undefined : scanTarget(list, at, early)
        const waiting = meant?.status === 'pending_approval' ? meant : undefined
        // Umgekehrt darf der Scan niemanden für die nächste einchecken, solange die Freigabe für die laufende fehlt.
        if (waiting && target && Date.parse(waiting.startsAt) < Date.parse(target.startsAt))
          throw refuse('assignment_not_approved', waiting)
        // Fehlt `before`, hat sich die Person seit dem ersten Senden ausgetragen. Der Scan zählt trotzdem nur einmal.
        if (!seen && target && plan && 'updates' in plan) {
          const entry = { clientId: input.clientId, type: plan.result, at, by: user.id }
          await saveEntry(trx, entry, target, plan.updates, list)
          return scanAnswer(displayName, target, plan.result, plan.updates)
        }
        if (waiting) throw refuse('assignment_not_approved', waiting)
        if (!meant || !target) {
          const next = await nextShift(trx, person.id, at)
          throw new ApiError(404, 'no_matching_assignment', { displayName, next })
        }
        if (plan?.result === 'not_checked_in') throw refuse('not_checked_in', target)
        return scanAnswer(displayName, target, null)
      })
    },
  )
}

const confirmed = (list: LockedAttendance[]) => list.filter((a) => a.status === 'confirmed')

/** Antwort auf einen Scan. `action` ist null, wenn sich nichts geändert hat, z. B. bei einem doppelten Scan. */
function scanAnswer(
  displayName: string,
  target: LockedAttendance,
  action: ScanType | null,
  updates: AttendanceUpdate[] = [],
) {
  const { id, title, startsAt, endsAt, checkedInAt, checkedOutAt } = target
  return {
    action,
    assignment: {
      id,
      displayName,
      title,
      startsAt,
      endsAt,
      checkedInAt,
      checkedOutAt,
      ...updates.find((u) => u.id === id),
    },
  }
}

/** Nächste oder laufende Schicht der Person, damit die Bereichsleitung sie an die richtige Stelle schicken kann */
async function nextShift(trx: Database, userId: string, at: number) {
  const row = await trx
    .selectFrom('shift_assignment as x')
    .innerJoin('shift as s', 's.id', 'x.shift_id')
    .innerJoin('area as a', 'a.id', 's.area_id')
    .innerJoin('festival as f', 'f.id', 'a.festival_id')
    .select(['a.name as areaName', 's.starts_at as startsAt', 's.ends_at as endsAt'])
    .where('f.is_active', '=', true)
    .where('x.user_id', '=', userId)
    .where('x.status', '=', 'confirmed')
    .where('s.ends_at', '>', new Date(at).toISOString())
    .orderBy('s.starts_at')
    .limit(1)
    .executeTakeFirst()
  return row ?? null
}

export default routes
