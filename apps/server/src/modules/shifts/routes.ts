import { minimumAgeInYear } from '@roa/shared'
import type { FastifyPluginAsync } from 'fastify'
import { rateLimitKeyByUser, requireUser } from '../../lib/auth.js'
import { ApiError, notFound } from '../../lib/errors.js'
import { getActiveFestival, requireActiveFestival } from '../../lib/festival.js'
import { intParam, uuidParam } from '../../lib/validate.js'
import { listShifts } from './queries.js'

const routes: FastifyPluginAsync = async (app) => {
  // Schichtplan des aktiven Jahres mit freien Plätzen (LH-F-10). Öffentlich ohne Namen, damit Interessierte
  // vor der Registrierung sehen, was es gibt. Angemeldete sehen zusätzlich ihren eigenen Stand.
  app.get('/shifts', async (request) => {
    const festival = await getActiveFestival(app.db)
    if (!festival) return { shifts: [] }
    return { shifts: await listShifts(app.db, festival.id, request.user?.id ?? null) }
  })

  // Selbst eintragen (LH-F-11), mit Freigabe (LH-F-14) und Mindestalter (LH-F-15).
  app.post(
    '/shifts/:id/signup',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: rateLimitKeyByUser } } },
    async (request, reply) => {
      const user = requireUser(request)
      const shiftId = intParam((request.params as { id: string }).id)
      const festival = await requireActiveFestival(app.db)
      if (festival.signupOpensAt && new Date(festival.signupOpensAt).getTime() > Date.now()) {
        throw new ApiError(409, 'signup_closed')
      }

      const assignment = await app.db.transaction().execute(async (trx) => {
        // Schicht sperren: Gleichzeitige Eintragungen in dieselbe Schicht laufen nacheinander (LH-NF-03).
        const shift = await trx
          .selectFrom('shift as s')
          .innerJoin('area as a', 'a.id', 's.area_id')
          .select([
            's.id',
            's.starts_at',
            's.ends_at',
            's.capacity',
            's.requires_approval',
            's.min_age',
            'a.min_age as area_min_age',
            'a.festival_id',
          ])
          .where('s.id', '=', shiftId)
          .forUpdate('s')
          .executeTakeFirst()
        if (!shift || shift.festival_id !== festival.id) throw notFound()
        if (new Date(shift.starts_at).getTime() <= Date.now()) throw new ApiError(409, 'shift_in_past')

        // Person sperren: Gleichzeitige Eintragungen derselben Person in überlappende Schichten verhindern.
        const person = await trx
          .selectFrom('app_user')
          .select('birth_year')
          .where('id', '=', user.id)
          .forUpdate()
          .executeTakeFirstOrThrow()

        const minAge = shift.min_age ?? shift.area_min_age
        if (minAge != null && minimumAgeInYear(person.birth_year, festival.year) < minAge) {
          throw new ApiError(409, 'shift_too_young', { minAge })
        }

        const own = await trx
          .selectFrom('shift_assignment as x')
          .innerJoin('shift as s', 's.id', 'x.shift_id')
          .select(['x.shift_id', 's.starts_at', 's.ends_at'])
          .where('x.user_id', '=', user.id)
          .where('x.status', '<>', 'cancelled')
          .execute()
        if (own.some((o) => o.shift_id === shift.id)) throw new ApiError(409, 'already_signed_up')
        const clash = own.find((o) => o.starts_at < shift.ends_at && shift.starts_at < o.ends_at)
        if (clash) throw new ApiError(409, 'shift_overlap', { shiftId: clash.shift_id })

        const { taken } = await trx
          .selectFrom('shift_assignment')
          .select((eb) => eb.fn.countAll<number>().as('taken'))
          .where('shift_id', '=', shift.id)
          .where('status', '<>', 'cancelled')
          .executeTakeFirstOrThrow()
        if (taken >= shift.capacity) throw new ApiError(409, 'shift_full')

        return trx
          .insertInto('shift_assignment')
          .values({
            shift_id: shift.id,
            user_id: user.id,
            status: shift.requires_approval ? 'pending_approval' : 'confirmed',
            source: 'self',
          })
          .returning(['id', 'status', 'shift_id'])
          .executeTakeFirstOrThrow()
      })

      app.events.emit('assignment.created', {
        assignmentId: assignment.id,
        shiftId: assignment.shift_id,
        userId: user.id,
        status: assignment.status,
        source: 'self',
      })
      return reply.status(201).send({ assignment: { id: assignment.id, status: assignment.status } })
    },
  )

  // Selbst austragen, auch kurzfristig (LH-F-12). Nach dem Check-in nicht mehr.
  app.post('/assignments/:id/cancel', async (request, reply) => {
    const user = requireUser(request)
    const id = uuidParam((request.params as { id: string }).id)
    const row = await app.db.transaction().execute(async (trx) => {
      const a = await trx
        .selectFrom('shift_assignment as x')
        .innerJoin('shift as s', 's.id', 'x.shift_id')
        .select(['x.id', 'x.user_id', 'x.status', 'x.shift_id', 'x.checked_in_at', 's.ends_at'])
        .where('x.id', '=', id)
        .forUpdate('x')
        .executeTakeFirst()
      if (!a || a.user_id !== user.id || a.status === 'cancelled') throw notFound()
      if (a.checked_in_at) throw new ApiError(409, 'conflict', { reason: 'checked_in' })
      if (new Date(a.ends_at).getTime() <= Date.now()) throw new ApiError(409, 'shift_in_past')
      const now = new Date().toISOString()
      await trx
        .updateTable('shift_assignment')
        .set({ status: 'cancelled', cancelled_at: now, cancelled_by: user.id, updated_at: now })
        .where('id', '=', id)
        .execute()
      return a
    })
    app.events.emit('assignment.cancelled', {
      assignmentId: row.id,
      shiftId: row.shift_id,
      userId: row.user_id,
      byUserId: user.id,
    })
    return reply.status(204).send()
  })
}

export default routes
