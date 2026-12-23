import type { ScanType } from '@roa/shared'
import type { Database } from '../../db/index.js'
import { ApiError } from '../../lib/errors.js'
import type { AttendancePlan } from './attendance.js'
import type { LockedAttendance } from './queries.js'

/**
 * Einträge zu Check-in und Schichtende in der Datenbank. Alle Funktionen erwarten, dass die Einteilungen der Person
 * gesperrt sind (lockAttendance).
 */

/** Zeiten einer Einteilung vor einem Eintrag, wie in scan_event.before gespeichert */
type Before = Pick<LockedAttendance, 'id' | 'checkedInAt' | 'checkedInBy' | 'checkedOutAt' | 'checkedOutBy'>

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
  updates: Extract<AttendancePlan, { updates: unknown }>['updates'],
  list: LockedAttendance[],
): Promise<void> {
  const before: Before[] = []
  for (const { id, checkedInAt, checkedOutAt } of updates) {
    const old = list.find((a) => a.id === id)
    if (!old) continue
    before.push({
      id,
      checkedInAt: old.checkedInAt,
      checkedInBy: old.checkedInBy,
      checkedOutAt: old.checkedOutAt,
      checkedOutBy: old.checkedOutBy,
    })
    await setTimes(trx, {
      id,
      checkedInAt,
      // Wer eingetragen hat, steht nur dort, wo sich etwas geändert hat.
      checkedInBy: checkedInAt === old.checkedInAt ? old.checkedInBy : by,
      checkedOutAt,
      checkedOutBy: checkedOutAt === old.checkedOutAt ? old.checkedOutBy : by,
    })
  }
  await trx
    .insertInto('scan_event')
    .values({
      client_id: clientId,
      assignment_id: target.id,
      type,
      scanned_at: new Date(at).toISOString(),
      scanned_by: by,
      before: JSON.stringify(before),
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
    .select(['client_id as clientId', 'before'])
    .where(
      'assignment_id',
      'in',
      list.map((a) => a.id),
    )
    .where('before', 'is not', null)
    .orderBy('seq', 'desc')
    .execute()
  const entries = rows.map((row) => ({ clientId: row.clientId, before: row.before as unknown as Before[] }))
  const index = entries.findIndex((e) => e.before.some((b) => b.id === target.id))
  const entry = entries[index]
  if (!entry) {
    // Einträge werden nach einer Woche gelöscht (deleteOldScans). Dann bleibt nur diese eine Schicht.
    const cleared =
      type === 'check_in' ? { checkedInAt: null, checkedInBy: null } : { checkedOutAt: null, checkedOutBy: null }
    return setTimes(trx, { ...target, ...cleared })
  }
  const ids = entry.before.map((b) => b.id)
  if (entries.slice(0, index).some((e) => e.before.some((b) => ids.includes(b.id))))
    throw new ApiError(409, 'newer_entry')
  for (const before of entry.before) await setTimes(trx, before)
  // Die Zeile bleibt: Sendet ein Handy denselben Scan noch einmal, zählt er nicht wieder.
  await trx.updateTable('scan_event').set({ before: null }).where('client_id', '=', entry.clientId).execute()
}

async function setTimes(trx: Database, { id, checkedInAt, checkedInBy, checkedOutAt, checkedOutBy }: Before) {
  await trx
    .updateTable('shift_assignment')
    .set({
      checked_in_at: checkedInAt,
      checked_in_by: checkedInBy,
      checked_out_at: checkedOutAt,
      checked_out_by: checkedOutBy,
      updated_at: new Date().toISOString(),
    })
    .where('id', '=', id)
    .execute()
}
