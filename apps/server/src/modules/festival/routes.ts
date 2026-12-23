import type { FastifyPluginAsync } from 'fastify'
import { getActiveFestival } from '../../lib/festival.js'

const routes: FastifyPluginAsync = async (app) => {
  // Öffentlich: aktuelles Festivaljahr.
  app.get('/festival/current', async () => ({ festival: await getActiveFestival(app.db) }))

  // Öffentlich: Bereiche des aktiven Jahres, z. B. für die Wunschbereiche bei der Registrierung.
  // Ansprechpartner sehen nur angemeldete Personen (LH-F-62).
  app.get('/festival/areas', async (request) => {
    const festival = await getActiveFestival(app.db)
    if (!festival) return { areas: [] }
    const rows = await app.db
      .selectFrom('area')
      .select([
        'id',
        'name',
        'description',
        'meeting_point as meetingPoint',
        'contact_info as contactInfo',
        'min_age as minAge',
        'sort_order as sortOrder',
      ])
      .where('festival_id', '=', festival.id)
      .orderBy('sort_order')
      .orderBy('name')
      .execute()
    const loggedIn = request.user !== null
    return { areas: rows.map((a) => (loggedIn ? a : { ...a, contactInfo: null, meetingPoint: null })) }
  })
}

export default routes
