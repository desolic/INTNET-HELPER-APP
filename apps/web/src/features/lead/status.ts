import { CHANGEOVER_MINUTES } from '@roa/shared'
import type { QueuedScan } from '../../api/scan-queue'
import type { LeadArea, LeadAssignment, LeadShift } from '../../api/types'

/**
 * Stand einer eingeteilten Person:
 * - pending: wartet auf Freigabe
 * - expected: Schicht hat noch nicht begonnen
 * - scanned: auf diesem Gerät gescannt, der Server weiß es noch nicht
 * - continuing: laut letztem Eintrag noch aus der Schicht davor da, für diese aber nicht bestätigt
 * - unsure: wie continuing, die Frist für den Check-in ist aber vorbei (LH-F-31)
 * - late: Schicht läuft, die Frist für den Check-in noch auch
 * - missing: nicht eingecheckt, Frist vorbei (LH-F-31)
 * - here: eingecheckt
 * - done: Schichtende eingetragen
 */
export type Presence =
  | 'pending'
  | 'expected'
  | 'scanned'
  | 'continuing'
  | 'unsure'
  | 'late'
  | 'missing'
  | 'here'
  | 'done'

const MINUTE = 60_000
/** So lange vor dem Ende gehen die Ersten, wie auf dem Server (modules/lead/attendance.ts). */
const CHANGEOVER_MS = CHANGEOVER_MINUTES * MINUTE
/** So lange bleibt eine beendete Schicht unter „Jetzt“, damit sich die letzten Einträge noch ändern lassen. */
const WRAP_UP_MS = 30 * MINUTE

const start = (s: LeadShift) => Date.parse(s.startsAt)
const end = (s: LeadShift) => Date.parse(s.endsAt)
const leavingFrom = (s: LeadShift) => end(s) - CHANGEOVER_MS

/**
 * Zählt vom geladenen Stand aus, nicht von der Uhr des Geräts: Ohne Verbindung weiß die App nicht, wer inzwischen da
 * ist, und darf niemanden neu als fehlend melden.
 */
export function presence(a: LeadAssignment, shift: LeadShift, area: LeadArea, waiting: QueuedScan[] = []): Presence {
  if (a.status === 'pending_approval') return 'pending'
  if (a.checkedOutAt) return 'done'
  // Wer schon eingecheckt ist, bei dem zählt erst ein Scan beim Gehen.
  const from = a.checkedInAt ? leavingFrom(shift) : Date.parse(a.checkInFrom)
  if (waiting.some((s) => s.qrHash === a.qrHash && s.scannedAt >= from && s.scannedAt < end(shift) + WRAP_UP_MS))
    return 'scanned'
  if (a.checkedInAt) return 'here'
  const loadedAt = Date.parse(area.now)
  if (loadedAt < start(shift)) return 'expected'
  const inTime = loadedAt < start(shift) + area.toleranceMinutes * MINUTE
  if (a.continuingFrom && loadedAt < end(shift)) return inTime ? 'continuing' : 'unsure'
  return inTime ? 'late' : 'missing'
}

/**
 * Besetzung einer Schicht:
 * - booked: vor Beginn, zählt die Eingeteilten. Auch danach noch, solange die App nichts Neueres geladen hat und niemand
 *   gescannt ist: „0 da“ wäre geraten.
 * - present: läuft, zählt die Anwesenden. Wer zum Schichtwechsel geht, zählt noch, wer vorher ging, nicht.
 * - werePresent: vorbei, zählt alle, die da waren
 */
export function countStaff(shift: LeadShift, area: LeadArea, now: number, waiting?: QueuedScan[]) {
  const states = shift.assignments.map((a) => ({ state: presence(a, shift, area, waiting), a }))
  const count = (...wanted: Presence[]) => states.filter(({ state }) => wanted.includes(state)).length
  const known = Date.parse(area.now) >= start(shift) || count('here', 'scanned', 'done') > 0
  const phase = now < start(shift) || !known ? 'booked' : now < end(shift) ? 'present' : 'werePresent'
  const leftEarly = states.filter(({ a }) => a.checkedOutAt && Date.parse(a.checkedOutAt) < leavingFrom(shift)).length
  const staff = {
    booked: states.length - count('pending'),
    present: count('here', 'scanned', 'done') - leftEarly,
    werePresent: count('here', 'scanned', 'done'),
  }[phase]
  return { phase, staff, unconfirmed: count('continuing', 'unsure') } as const
}

/** Einträge von Hand. left: Die Person ist nach der Schicht davor gegangen. */
export type Entry = 'checkIn' | 'checkOut' | 'wasHere' | 'left' | 'undoCheckIn' | 'undoCheckOut'

/** Welche Einträge gerade Sinn ergeben. Der Server prüft alle noch einmal. */
export function possibleEntries(a: LeadAssignment, shift: LeadShift, now: number): Entry[] {
  if (a.status === 'pending_approval') return []
  if (a.checkedOutAt) return ['undoCheckOut']
  const started = start(shift) <= now
  if (a.checkedInAt) return started ? ['undoCheckIn', 'checkOut'] : ['undoCheckIn']
  const entries: Entry[] = []
  if (a.continuingFrom && started) entries.push('left')
  // Wer kurz vor dem Ende noch nicht eingecheckt ist, kommt nicht mehr, sondern wurde vergessen: Ein Schritt trägt die
  // ganze Schicht nach. Ein Check-in ergäbe nur die letzten Minuten.
  if (now >= leavingFrom(shift)) entries.push('wasHere')
  else if (now >= Date.parse(a.checkInFrom)) entries.push('checkIn')
  return entries
}

export interface ShiftGroups {
  now: LeadShift[]
  next: LeadShift[]
  later: LeadShift[]
  past: LeadShift[]
}

/** Teilt die Schichten auf: laufende, die als Nächstes beginnenden, spätere und vergangene (neueste zuerst). */
export function groupShifts(shifts: LeadShift[], now: number): ShiftGroups {
  const lasts = (s: LeadShift) => end(s) + (s.assignments.length > 0 ? WRAP_UP_MS : 0)
  const started = shifts.filter((s) => start(s) <= now)
  const future = shifts.filter((s) => start(s) > now)
  const nextStart = Math.min(...future.map(start))
  return {
    now: started.filter((s) => now < lasts(s)),
    next: future.filter((s) => start(s) === nextStart),
    later: future.filter((s) => start(s) !== nextStart),
    past: started.filter((s) => now >= lasts(s)).reverse(),
  }
}
