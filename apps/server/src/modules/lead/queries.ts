import { HELPER_QR_PREFIX } from '@roa/shared'
import { sql } from 'kysely'
import type { Database } from '../../db/index.js'
import { sha256 } from '../../lib/crypto.js'
import { type Attendance, checkInOpensAt, continuingFrom } from './attendance.js'

export interface LeadAssignmentDto {
  id: string
  status: 'pending_approval' | 'confirmed'
  displayName: string
  /** Nur bei bestätigten Einteilungen und bis PHONE_HOURS nach der Schicht */
  phone: string | null
  /** Erfahrung aus dem Profil, nur solange die Freigabe aussteht */
  experience: string | null
  checkedInAt: string | null
  checkedOutAt: string | null
  /** Ab wann der Check-in von Hand geht (checkInOpensAt) */
  checkInFrom: string
  /** Einteilung davor, aus der die Person laut letztem Eintrag noch da ist, sonst null (continuingFrom) */
  continuingFrom: string | null
  /**
   * SHA-256 des QR-Inhalts. Damit nennt die App nach einem Scan auch ohne Verbindung den Namen. Einchecken lässt sich
   * damit nicht, und das zufällige Token (144 Bit) lässt sich daraus nicht zurückrechnen.
   */
  qrHash: string
}

export interface LeadShiftDto {
  id: number
  title: string | null
  kind: string
  startsAt: string
  endsAt: string
  capacity: number
  requiredCount: number
  assignments: LeadAssignmentDto[]
}

/**
 * So viele Stunden nach einer Schicht sieht die Bereichsleitung die Telefonnummern noch, danach braucht sie sie nicht
 * mehr (LH-NF-04). Vorschlag, mit dem Verein abzustimmen (Lastenheft, offener Punkt 23).
 */
const PHONE_HOURS = 4

/** Alle Schichten eines Bereichs mit den eingeteilten Personen (LH-F-80). */
export async function listAreaShifts(db: Database, areaId: number, earlyMinutes: number): Promise<LeadShiftDto[]> {
  const shifts = await db
    .selectFrom('shift')
    .select([
      'id',
      'title',
      'kind',
      'starts_at as startsAt',
      'ends_at as endsAt',
      'capacity',
      'required_count as requiredCount',
    ])
    .where('area_id', '=', areaId)
    .orderBy('starts_at')
    .orderBy('id')
    .execute()
  const people = await db
    .selectFrom('shift_assignment as x')
    .innerJoin('shift as s', 's.id', 'x.shift_id')
    .innerJoin('app_user as u', 'u.id', 'x.user_id')
    .select([
      'x.id',
      'x.shift_id as shiftId',
      'x.user_id as userId',
      'x.status',
      's.starts_at as startsAt',
      's.ends_at as endsAt',
      'u.display_name as displayName',
      'u.phone',
      'u.experience',
      'u.qr_token as qrToken',
      'x.checked_in_at as checkedInAt',
      'x.checked_out_at as checkedOutAt',
    ])
    .where('s.area_id', '=', areaId)
    .where('x.status', '<>', 'cancelled')
    .orderBy('u.display_name')
    .orderBy('x.id')
    .execute()

  const phonesSince = Date.now() - PHONE_HOURS * 3_600_000
  const confirmedShifts = (userId: string) => people.filter((p) => p.userId === userId && p.status === 'confirmed')
  return shifts.map((s) => ({
    ...s,
    requiredCount: s.requiredCount ?? s.capacity,
    assignments: people
      .filter((p) => p.shiftId === s.id)
      .map((p) => {
        const confirmed = p.status === 'confirmed'
        return {
          id: p.id,
          status: p.status as LeadAssignmentDto['status'],
          displayName: p.displayName,
          phone: confirmed && Date.parse(p.endsAt) > phonesSince ? p.phone : null,
          experience: confirmed ? null : p.experience,
          checkedInAt: p.checkedInAt,
          checkedOutAt: p.checkedOutAt,
          checkInFrom: new Date(checkInOpensAt(confirmedShifts(p.userId), p, earlyMinutes)).toISOString(),
          continuingFrom: (confirmed && continuingFrom(confirmedShifts(p.userId), p)?.id) || null,
          qrHash: sha256(HELPER_QR_PREFIX + p.qrToken),
        }
      }),
  }))
}

export interface LockedAttendance extends Attendance {
  status: string
  title: string | null
  checkedInBy: string | null
  checkedOutBy: string | null
}

/**
 * Sperrt alle Einteilungen einer Person im Bereich, immer in derselben Reihenfolge. Gleichzeitige Scans derselben Person
 * und ein Austragen durch sie selbst laufen damit nacheinander. Die Person selbst nicht sperren: Das Austragen hält die
 * Einteilung und braucht über cancelled_by die Person, beide warteten dann aufeinander.
 */
export async function lockAttendance(trx: Database, userId: string, areaId: number): Promise<LockedAttendance[]> {
  return trx
    .selectFrom('shift_assignment as x')
    .innerJoin('shift as s', 's.id', 'x.shift_id')
    .select([
      'x.id',
      'x.status',
      's.title',
      's.starts_at as startsAt',
      's.ends_at as endsAt',
      'x.checked_in_at as checkedInAt',
      'x.checked_in_by as checkedInBy',
      'x.checked_out_at as checkedOutAt',
      'x.checked_out_by as checkedOutBy',
    ])
    .where('x.user_id', '=', userId)
    .where('x.status', '<>', 'cancelled')
    .where('s.area_id', '=', areaId)
    .orderBy('x.id')
    .forUpdate('x')
    .execute()
}

/**
 * Löscht verarbeitete Scans und Einträge von Hand. Gebraucht werden sie, solange die App denselben Scan noch einmal
 * senden kann, also einen Tag (scanSchema), und zum Zurücknehmen (entries.ts).
 */
export async function deleteOldScans(db: Database, days = 7): Promise<void> {
  await db
    .deleteFrom('scan_event')
    .where('received_at', '<', sql<string>`now() - make_interval(days => ${days})`)
    .execute()
}
