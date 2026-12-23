import type { FastifyPluginAsync } from 'fastify'
import admin from './admin/routes.js'
import auth from './auth/routes.js'
import content from './content/routes.js'
import festival from './festival/routes.js'
import lead from './lead/routes.js'
import me from './me/routes.js'
import news from './news/routes.js'
import notify from './notify/routes.js'
import push from './push/routes.js'
import shifts from './shifts/routes.js'

/** Alle API-Module. Jedes Modul registriert seine Routen unter /api. */
export const modules: FastifyPluginAsync[] = [auth, me, festival, shifts, lead, admin, content, news, push, notify]
