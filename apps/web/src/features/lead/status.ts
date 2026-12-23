import type { QueuedScan } from '../../api/scan-queue'
import type { LeadArea, LeadAssignment, LeadShift } from '../../api/types'

/**
 * Stand einer eingeteilten Person:
 * - pending: wartet auf Freigabe
 * - expected: Schicht hat noch nicht begonnen
 * - scanned: auf diesem Gerät gescannt, der Server weiß es noch nicht
 * - continuing: laut letztem Eintrag noch aus der Schicht davor da, für diese aber nicht bestätigt
 * - late: Schicht läuft, die Frist für den Check-in noch auch (LH-F-31)
 * - missing: nicht eingecheckt, Frist vorbei (LH-F-31)
 * - here: eingecheckt
 * - done: Schichtende eingetragen
 */
export type Presence = 'pending' | 'expected' | 'scanned' | 'continuing' | 'late' | 'missing' | 'here' | 'done'

const MINUTE = 60_000
/** So lange bleibt eine beendete Schicht unter „Jetzt“, wenn noch jemand ohne Schichtende da ist. */
const WRAP_UP_MS = 30 * MINUTE

const start = (s: LeadShift) => Date.parse(s.startsAt)
const end = (s: LeadShift) => Date.parse(s.endsAt)

/**
 * Zählt vom geladenen Stand aus, nicht von der Uhr des Geräts: Ohne Verbindung weiß die App nicht, wer inzwischen da
 * ist, und darf niemanden neu als fehlend melden.
 */
export function presence(a: LeadAssignment, shift: LeadShift, area: LeadArea, waiting: QueuedScan[] = []): Presence {
  if (a.status === 'pending_approval') return 'pending'
  if (a.checkedOutAt) return 'done'
  if (a.checkedInAt) return 'here'
  const opensAt = start(shift) - area.earlyMinutes * MINUTE
  if (waiting.some((s) => s.qrHash === a.qrHash && s.scannedAt >= opensAt && s.scannedAt < end(shift) + WRAP_UP_MS))
    return 'scanned'
  const loadedAt = Date.parse(area.now)
  if (loadedAt < start(shift)) return 'expected'
  if (a.continuing) return 'continuing'
  return loadedAt < start(shift) + area.toleranceMinutes * MINUTE ? 'late' : 'missing'
}

/** Wie viele Personen da sind oder waren. Vor Beginn zählen die Eingeteilten. */
export function countStaff(shift: LeadShift, area: LeadArea, now: number, waiting?: QueuedScan[]) {
  const started = start(shift) <= now
  const states = shift.assignments.map((a) => presence(a, shift, area, waiting))
  const count = (...wanted: Presence[]) => states.filter((s) => wanted.includes(s)).length
  return {
    started,
    staff: started ? count('here', 'done', 'scanned') : states.length - count('pending'),
    unconfirmed: count('continuing'),
  }
}

export interface ShiftGroups {
  now: LeadShift[]
  next: LeadShift[]
  later: LeadShift[]
  past: LeadShift[]
}

/** Teilt die Schichten auf: laufende, die als Nächstes beginnenden, spätere und vergangene (neueste zuerst). */
export function groupShifts(shifts: LeadShift[], now: number): ShiftGroups {
  const stillHere = (s: LeadShift) => s.assignments.some((a) => a.checkedInAt && !a.checkedOutAt)
  const isNow = (s: LeadShift) => start(s) <= now && (now < end(s) || (now < end(s) + WRAP_UP_MS && stillHere(s)))
  const future = shifts.filter((s) => start(s) > now)
  const nextStart = Math.min(...future.map(start))
  return {
    now: shifts.filter(isNow),
    next: future.filter((s) => start(s) === nextStart),
    later: future.filter((s) => start(s) !== nextStart),
    past: shifts.filter((s) => start(s) <= now && !isNow(s)).toReversed(),
  }
}
