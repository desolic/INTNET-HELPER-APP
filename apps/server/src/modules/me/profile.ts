import type { NotifyEmailMode } from '@roa/shared'
import type { Database } from '../../db/index.js'

export interface MeDto {
  id: string
  email: string
  displayName: string
  phone: string
  tshirtSize: string
  birthYear: number
  experience: string | null
  isOrga: boolean
  leadAreaIds: number[]
  /** Schicht-Infos per E-Mail: nur wenn Push nicht ankommt, oder immer (LH-F-52) */
  notifyEmail: NotifyEmailMode
  /** Geräte mit Push-Abo (LH-F-50) */
  pushDeviceCount: number
  createdAt: string
}

export async function loadMe(db: Database, userId: string): Promise<MeDto> {
  const u = await db
    .selectFrom('app_user')
    .select([
      'id',
      'email',
      'display_name as displayName',
      'phone',
      'tshirt_size as tshirtSize',
      'birth_year as birthYear',
      'experience',
      'is_orga as isOrga',
      'notify_email as notifyEmail',
      'created_at as createdAt',
    ])
    .where('id', '=', userId)
    .executeTakeFirstOrThrow()
  const leads = await db.selectFrom('area_lead').select('area_id').where('user_id', '=', userId).execute()
  const push = await db
    .selectFrom('push_subscription')
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where('user_id', '=', userId)
    .executeTakeFirstOrThrow()
  return {
    ...u,
    notifyEmail: u.notifyEmail as NotifyEmailMode,
    leadAreaIds: leads.map((l) => l.area_id),
    pushDeviceCount: Number(push.n),
  }
}
