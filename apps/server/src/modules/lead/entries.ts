import type { ScanType } from '@roa/shared'
import { sql } from 'kysely'
import type { Database } from '../../db/index.js'
import { ApiError } from '../../lib/errors.js'
import type { AttendanceUpdate } from './attendance.js'
import type { LockedAttendance } from './queries.js'

/**
 * Einträge zu Check-in und Schichtende in der Datenbank. Alle Funktionen erwarten, dass die Einteilungen der Person
 * gesperrt sind (lockAttendance).
 */

type Times = Pick<LockedAttendance, 'checkedInAt' | 'checkedInBy' | 'checkedOutAt' | 'checkedOutBy'>
/** Was ein Eintrag an einer Einteilung geändert hat, mit den Zeiten davor, wie in scan_event.before gespeichert */
type Before = { id: string } & Partial<Times>

/** Zeile aus scan_event, die sich noch zurücknehmen lässt */
interface Saved {
  clientId: string
  assignmentId: string | null
  before: Before[]
}

interface Entry {
  /** Bei einem Scan die Kennung vom Gerät */
  clientId: string
  type: ScanType
  /** Zeitpunkt des Scans bzw. des Eintrags von Hand */
  at: number
  by: string
}

/** Speichert die geplanten Zeiten, dazu die davor, damit sich der ganze Eintrag zurücknehmen lässt. */
export async function saveEntry(
  trx: Database,
  { clientId, type, at, by }: Entry,
  target: LockedAttendance,
  updates: AttendanceUpdate[],
  list: LockedAttendance[],
): Promise<void> {
  const before: Before[] = []
  for (const { id, checkedInAt, checkedOutAt } of updates) {
    const old = list.find((a) => a.id === id)
    if (!old) continue
    // Wer eingetragen hat, steht nur dort, wo sich etwas geändert hat.
    const cameIn = checkedInAt !== old.checkedInAt
    const left = checkedOutAt !== old.checkedOutAt
    before.push({
      id,
      ...(cameIn && { checkedInAt: old.checkedInAt, checkedInBy: old.checkedInBy }),
      ...(left && { checkedOutAt: old.checkedOutAt, checkedOutBy: old.checkedOutBy }),
    })
    await setTimes(trx, {
      id,
      ...(cameIn && { checkedInAt, checkedInBy: by }),
      ...(left && { checkedOutAt, checkedOutBy: by }),
    })
  }
  // Ein früherer Scan, der verspätet ankommt, verbessert nur die Zeit eines Check-ins. „Zurücknehmen“ meint den ganzen
  // Check-in, also den Eintrag davor. Gespeichert ist deshalb nur, was sich an anderen Schichten geändert hat.
  const correction = type === 'check_in' && target.checkedInAt !== null
  await trx
    .insertInto('scan_event')
    .values({
      client_id: clientId,
      assignment_id: target.id,
      type,
      scanned_at: new Date(at).toISOString(),
      scanned_by: by,
      before: JSON.stringify(correction ? before.filter((b) => b.id !== target.id) : before),
    })
    .execute()
}

/**
 * Nimmt den letzten Eintrag zu einer Einteilung zurück, mit allem, was er an anderen Schichten der Person geändert hat.
 * Ist dort seitdem etwas dazugekommen, muss zuerst das zurück.
 */
export async function undoEntry(
  trx: Database,
  type: ScanType,
  target: LockedAttendance,
  list: LockedAttendance[],
): Promise<void> {
  // Schon zurückgenommen, etwa durch zweimaliges Tippen: Nicht auch noch den Eintrag davor zurücknehmen.
  if (!(type === 'check_in' ? target.checkedInAt : target.checkedOutAt)) return
  if (type === 'check_in' && target.checkedOutAt) throw new ApiError(409, 'newer_entry')

  const rows = await trx
    .selectFrom('scan_event')
    .select(['client_id as clientId', 'assignment_id as assignmentId', 'before'])
    .where(
      'assignment_id',
      'in',
      list.map((a) => a.id),
    )
    .where('before', 'is not', null)
    .orderBy('seq', 'desc')
    .execute()
  const entries = rows.map((row) => ({ ...row, before: row.before as unknown as Before[] }))
  // Der Eintrag, seit dem die Zeit dasteht. Spätere können sie nur verschoben haben.
  const time = type === 'check_in' ? 'checkedInAt' : 'checkedOutAt'
  const index = entries.findIndex((e) => e.before.some((b) => b.id === target.id && b[time] === null))
  const entry = entries[index]
  if (!entry) {
    // Einträge werden nach einer Woche gelöscht (deleteOldScans). Dann bleibt nur diese eine Schicht.
    const cleared =
      type === 'check_in' ? { checkedInAt: null, checkedInBy: null } : { checkedOutAt: null, checkedOutBy: null }
    return setTimes(trx, { id: target.id, ...cleared })
  }
  const newer = entries.slice(0, index)
  const isCorrection = (e: Saved) => e.before.every((b) => b.id !== e.assignmentId)
  const ids = entry.before.map((b) => b.id)
  // Auch eine Korrektur kann ein Schichtende eingetragen haben. Ohne den Check-in dazu darf es nicht stehen bleiben.
  const leavesEnd = (b: Before) =>
    b.checkedInAt === null && b.checkedOutAt === undefined && list.find((a) => a.id === b.id)?.checkedOutAt
  if (entry.before.some(leavesEnd) || newer.some((e) => !isCorrection(e) && e.before.some((b) => ids.includes(b.id))))
    throw new ApiError(409, 'newer_entry')
  // Spätere Korrekturen dieses Check-ins (siehe saveEntry) gehören dazu, die neueste zuerst.
  const moved = entry.before.filter((b) => b.checkedInAt !== undefined).map((b) => b.id)
  const corrections = newer.filter((e) => isCorrection(e) && moved.includes(e.assignmentId ?? ''))
  for (const before of corrections.flatMap((e) => e.before)) {
    const now = list.find((a) => a.id === before.id)
    // Was inzwischen zurückgenommen ist, trägt eine Korrektur nicht wieder ein.
    const { checkedInAt, checkedInBy, checkedOutAt, checkedOutBy } = before
    await setTimes(trx, {
      id: before.id,
      ...(now?.checkedInAt && { checkedInAt, checkedInBy }),
      ...(now?.checkedOutAt && { checkedOutAt, checkedOutBy }),
    })
  }
  for (const before of entry.before) await setTimes(trx, before)
  // Die Zeilen bleiben: Sendet ein Handy denselben Scan noch einmal, zählt er nicht wieder.
  await trx
    .updateTable('scan_event')
    .set({ before: null })
    .where(
      'client_id',
      'in',
      [entry, ...corrections].map((e) => e.clientId),
    )
    .execute()
}

/** Setzt nur die angegebenen Zeiten. */
async function setTimes(trx: Database, { id, checkedInAt, checkedInBy, checkedOutAt, checkedOutBy }: Before) {
  // Wer früher eingetragen hat, kann sein Konto inzwischen gelöscht haben. Dann bleibt das Feld leer.
  const account = (by: string | null = null) => sql<string | null>`(select id from app_user where id = ${by})`
  await trx
    .updateTable('shift_assignment')
    .set({
      ...(checkedInAt !== undefined && { checked_in_at: checkedInAt, checked_in_by: account(checkedInBy) }),
      ...(checkedOutAt !== undefined && { checked_out_at: checkedOutAt, checked_out_by: account(checkedOutBy) }),
      updated_at: new Date().toISOString(),
    })
    .where('id', '=', id)
    .execute()
}
