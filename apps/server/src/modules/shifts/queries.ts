import { sql } from 'kysely'
import type { Database } from '../../db/index.js'

export interface ShiftDto {
  id: number
  areaId: number
  areaName: string
  title: string | null
  kind: string
  startsAt: string
  endsAt: string
  capacity: number
  requiredCount: number
  taken: number
  free: number
  minAge: number | null
  requiresApproval: boolean
  notes: string | null
  myStatus: 'pending_approval' | 'confirmed' | null
  myAssignmentId: string | null
}

/** Alle Schichten eines Festivaljahrs mit Belegung. taken zählt bestätigte und noch nicht freigegebene Einteilungen. */
export async function listShifts(db: Database, festivalId: number, userId: string | null): Promise<ShiftDto[]> {
  const rows = await db
    .selectFrom('shift as s')
    .innerJoin('area as a', 'a.id', 's.area_id')
    .leftJoin('shift_assignment as mine', (join) =>
      join
        .onRef('mine.shift_id', '=', 's.id')
        .on('mine.user_id', '=', userId ?? '00000000-0000-0000-0000-000000000000')
        .on('mine.status', '<>', 'cancelled'),
    )
    .select([
      's.id',
      's.area_id as areaId',
      'a.name as areaName',
      's.title',
      's.kind',
      's.starts_at as startsAt',
      's.ends_at as endsAt',
      's.capacity',
      's.required_count as requiredCount',
      sql<number | null>`coalesce(s.min_age, a.min_age)`.as('minAge'),
      's.requires_approval as requiresApproval',
      's.notes',
      'mine.status as myStatus',
      'mine.id as myAssignmentId',
      sql<number>`(select count(*) from shift_assignment x where x.shift_id = s.id and x.status <> 'cancelled')`.as(
        'taken',
      ),
    ])
    .where('a.festival_id', '=', festivalId)
    .orderBy('s.starts_at')
    .orderBy('a.sort_order')
    .orderBy('s.id')
    .execute()
  return rows.map((r) => ({
    ...r,
    requiredCount: r.requiredCount ?? r.capacity,
    free: Math.max(0, r.capacity - r.taken),
    myStatus: (r.myStatus as ShiftDto['myStatus']) ?? null,
    myAssignmentId: r.myAssignmentId ?? null,
  }))
}

export interface MyAssignmentDto {
  id: string
  status: string
  source: string
  checkedInAt: string | null
  checkedOutAt: string | null
  shift: {
    id: number
    areaId: number
    areaName: string
    meetingPoint: string | null
    contactInfo: string | null
    title: string | null
    kind: string
    startsAt: string
    endsAt: string
    notes: string | null
  }
}

/** Eigene, nicht abgesagte Einteilungen im Festivaljahr, nach Beginn sortiert. */
export async function listMyShifts(db: Database, festivalId: number, userId: string): Promise<MyAssignmentDto[]> {
  const rows = await db
    .selectFrom('shift_assignment as x')
    .innerJoin('shift as s', 's.id', 'x.shift_id')
    .innerJoin('area as a', 'a.id', 's.area_id')
    .select([
      'x.id',
      'x.status',
      'x.source',
      'x.checked_in_at as checkedInAt',
      'x.checked_out_at as checkedOutAt',
      's.id as shiftId',
      's.area_id as areaId',
      'a.name as areaName',
      'a.meeting_point as meetingPoint',
      'a.contact_info as contactInfo',
      's.title',
      's.kind',
      's.starts_at as startsAt',
      's.ends_at as endsAt',
      's.notes',
    ])
    .where('x.user_id', '=', userId)
    .where('x.status', '<>', 'cancelled')
    .where('a.festival_id', '=', festivalId)
    .orderBy('s.starts_at')
    .execute()
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    source: r.source,
    checkedInAt: r.checkedInAt,
    checkedOutAt: r.checkedOutAt,
    shift: {
      id: r.shiftId,
      areaId: r.areaId,
      areaName: r.areaName,
      meetingPoint: r.meetingPoint,
      contactInfo: r.contactInfo,
      title: r.title,
      kind: r.kind,
      startsAt: r.startsAt,
      endsAt: r.endsAt,
      notes: r.notes,
    },
  }))
}
