import type { Database } from '../db/index.js'
import { ApiError } from './errors.js'

export interface ActiveFestival {
  id: number
  year: number
  name: string
  startsOn: string
  endsOn: string
  signupOpensAt: string | null
  mapImagePath: string | null
}

export async function getActiveFestival(db: Database): Promise<ActiveFestival | null> {
  const row = await db
    .selectFrom('festival')
    .select([
      'id',
      'year',
      'name',
      'starts_on as startsOn',
      'ends_on as endsOn',
      'signup_opens_at as signupOpensAt',
      'map_image_path as mapImagePath',
    ])
    .where('is_active', '=', true)
    .executeTakeFirst()
  return row ?? null
}

export async function requireActiveFestival(db: Database): Promise<ActiveFestival> {
  const f = await getActiveFestival(db)
  if (!f) throw new ApiError(409, 'no_active_festival')
  return f
}
