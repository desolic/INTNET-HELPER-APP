import type { ScanType } from '@roa/shared'

/**
 * Was ein Scan bedeutet (LH-F-30, LH-F-40). Reine Funktionen ohne Datenbank.
 *
 * Der QR-Code nennt nur die Person, und die Bereichsleitung stellt nichts ein. Allein der Zeitpunkt bestimmt die
 * Schicht, damit ein zweiter Scan nie eine andere trifft. Bis 15 Minuten vor dem Ende dieser Schicht ist die Person
 * gekommen (Check-in), danach geht sie (Schichtende).
 *
 * Eine Schicht dauert höchstens 2 Stunden (LH-F-17), viele Einsätze bestehen deshalb aus mehreren Schichten direkt
 * hintereinander. In den letzten 15 Minuten meint ein Scan dann schon die nächste Schicht: Die Person bleibt.
 */

/** Einteilung einer Person im Bereich */
export interface Attendance {
  id: string
  startsAt: string
  endsAt: string
  checkedInAt: string | null
  checkedOutAt: string | null
}

export type AttendancePlan =
  /** `updates` enthält neue Zeiten für die gemeinte Schicht und, bei Folgeschichten, für die davor. */
  | { result: ScanType; updates: Pick<Attendance, 'id' | 'checkedInAt' | 'checkedOutAt'>[] }
  | { result: 'already' | 'not_checked_in' | 'too_early' }

const MINUTE = 60_000
/** Rund um das Schichtende (siehe oben). Bis zu diesem Abstand gelten zwei Schichten auch als direkt hintereinander. */
const CHANGEOVER_MS = 15 * MINUTE
/** So lange nach dem Ende einer Schicht gehört ein Scan noch zu ihr. */
const LATE_CHECK_OUT_MS = 4 * 60 * MINUTE
/** Ein Scan so kurz nach dem Check-in ist ein doppelter Scan und kein Schichtende. */
const DOUBLE_SCAN_MS = 5 * MINUTE

const start = (a: Attendance) => Date.parse(a.startsAt)
const end = (a: Attendance) => Date.parse(a.endsAt)
const iso = (ms: number) => new Date(ms).toISOString()
const follows = (a: Attendance, before: Attendance) => start(a) - end(before) <= CHANGEOVER_MS
const byStart = <T extends Attendance>(list: T[]) => list.toSorted((a, b) => start(a) - start(b))

/** Schicht, die ein Scan zum Zeitpunkt `at` meint. `list` sind die Schichten der Person im Bereich. */
export function scanTarget<T extends Attendance>(list: T[], at: number, earlyMinutes: number): T | undefined {
  return byStart(list).findLast((a, i, sorted) => {
    const before = sorted[i - 1]
    let opensAt = start(a) - earlyMinutes * MINUTE
    if (before)
      opensAt = follows(a, before) ? end(before) - CHANGEOVER_MS : Math.max(opensAt, end(before) + CHANGEOVER_MS)
    return opensAt <= at && at <= end(a) + LATE_CHECK_OUT_MS
  })
}

/** Plant die Änderung für einen Scan. `target` ist die gemeinte Schicht aus `list` (scanTarget). */
export function planScan(list: Attendance[], target: Attendance, at: number): AttendancePlan {
  const leaving = at >= end(target) - CHANGEOVER_MS
  if (!target.checkedInAt) return leaving ? checkOut(list, target, at) : checkIn(list, target, at)
  const checkedInAt = Date.parse(target.checkedInAt)
  // Ein anderes Handy war schneller, obwohl dieser Scan der ältere ist. Die Person ist also schon früher gekommen.
  if (!leaving && at < checkedInAt) return checkIn(list, target, at)
  if (target.checkedOutAt || !leaving || at - checkedInAt < DOUBLE_SCAN_MS) return { result: 'already' }
  return checkOut(list, target, at)
}

/**
 * Plant einen Eintrag von Hand. Das Schichtende geht auch ohne Check-in: Dann war die Person seit dem geplanten Beginn
 * da. Nach der Schicht zählen die geplanten Zeiten, weil die wirklichen niemand mehr kennt.
 */
export function planManual(type: ScanType, list: Attendance[], target: Attendance, now: number): AttendancePlan {
  if (type === 'check_in') {
    if (target.checkedInAt) return { result: 'already' }
    // Der Check-in beendet die Schicht davor. Das geht wie beim Scan erst in deren letzten 15 Minuten.
    if (openBefore(list, target).some((a) => a.checkedInAt && now < end(a) - CHANGEOVER_MS))
      return { result: 'too_early' }
    return checkIn(list, target, now < end(target) ? now : start(target))
  }
  if (target.checkedOutAt) return { result: 'already' }
  const plan = checkOut(list, target, now)
  if (plan.result !== 'not_checked_in') return plan
  return checkOut(list, { ...target, checkedInAt: target.startsAt }, now)
}

/**
 * Einteilung davor, aus der die Person laut letztem Eintrag noch da ist. Ob sie für `target` bleibt, ist damit nicht
 * bestätigt.
 */
export function continuingFrom<T extends Attendance>(list: T[], target: T): T | undefined {
  return target.checkedInAt ? undefined : openBefore(list, target).find((a) => a.checkedInAt)
}

function checkIn(list: Attendance[], target: Attendance, at: number): AttendancePlan {
  const before = openBefore(list, target)
  const [previous] = before
  // Seit dem Ende der Schicht davor ist mehr Zeit vergangen als beim Wechsel üblich, und niemand hat die Person
  // ausgetragen: Dann ist sie geblieben, und beide Schichten zählen wie geplant ohne Lücke.
  const stayed = previous?.checkedInAt && at > end(previous) + CHANGEOVER_MS
  const from = stayed ? Math.min(at, start(target)) : at
  // Eine Schicht davor ohne eigenen Check-in hat die Person vielleicht ausgelassen, sie bleibt offen.
  const updates = before.filter((a) => a.checkedInAt).map((a) => close(list, a, from))
  // Kommt der Scan verspätet an, kann die Schicht davor schon mit einer späteren Zeit beendet sein.
  const closed = chainBefore(list, target)[before.length]
  if (closed?.checkedOutAt && Date.parse(closed.checkedOutAt) > from) updates.push(close(list, closed, from))
  // Aus demselben Grund kann die Person für eine Schicht danach schon eingecheckt sein.
  const present = { ...target, checkedInAt: iso(from) }
  const next = nextCheckIn(list, target)
  if (!present.checkedOutAt && next !== undefined) present.checkedOutAt = close(list, present, next).checkedOutAt
  const { id, checkedInAt, checkedOutAt } = present
  return { result: 'check_in', updates: [...updates, { id, checkedInAt, checkedOutAt }] }
}

function checkOut(list: Attendance[], target: Attendance, at: number): AttendancePlan {
  if (target.checkedInAt) return { result: 'check_out', updates: [close(list, target, at)] }
  // Ohne eigenen Check-in, aber noch aus einer Schicht davor da: Der Scan am Ende belegt den ganzen Einsatz.
  const before = openBefore(list, target)
  const first = before.findIndex((a) => a.checkedInAt)
  if (first === -1) return { result: 'not_checked_in' }
  return { result: 'check_out', updates: [...before.slice(0, first + 1), target].map((a) => close(list, a, at)) }
}

/** Schichten direkt vor `target` bis zu einer Pause, die nächstliegende zuerst */
function chainBefore<T extends Attendance>(list: T[], target: T): T[] {
  const result: T[] = []
  let next = target
  for (const a of byStart(list).toReversed()) {
    if (start(a) >= start(next)) continue
    if (!follows(next, a)) break
    result.push(a)
    next = a
  }
  return result
}

/** Wie chainBefore, aber nur bis zur letzten Schicht mit eingetragenem Schichtende */
function openBefore<T extends Attendance>(list: T[], target: T): T[] {
  const chain = chainBefore(list, target)
  const closed = chain.findIndex((a) => a.checkedOutAt)
  return closed === -1 ? chain : chain.slice(0, closed)
}

/** Erster Check-in in den Schichten direkt nach `target` */
function nextCheckIn(list: Attendance[], target: Attendance): number | undefined {
  let last = target
  for (const a of byStart(list)) {
    if (start(a) <= start(last)) continue
    if (!follows(a, last)) return undefined
    if (a.checkedInAt) return Date.parse(a.checkedInAt)
    last = a
  }
  return undefined
}

/**
 * Trägt das Schichtende ein, spätestens 15 Minuten nach dem geplanten: Wer später scannt, hat es vorher vergessen. Und
 * spätestens mit dem Check-in für die Schicht danach, sonst zählte dieselbe Zeit doppelt.
 */
function close(list: Attendance[], a: Attendance, at: number) {
  const checkedInAt = a.checkedInAt ?? a.startsAt
  const latest = at <= end(a) + CHANGEOVER_MS ? at : end(a)
  const checkedOutAt = Math.max(Math.min(latest, nextCheckIn(list, a) ?? latest), Date.parse(checkedInAt))
  return { id: a.id, checkedInAt, checkedOutAt: iso(checkedOutAt) }
}
