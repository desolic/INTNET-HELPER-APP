import { CHANGEOVER_MINUTES, type ScanType } from '@roa/shared'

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

export type AttendanceUpdate = Pick<Attendance, 'id' | 'checkedInAt' | 'checkedOutAt'>

export type AttendancePlan =
  /** `updates` enthält neue Zeiten für die gemeinte Schicht und, bei Folgeschichten, für die davor. */
  { result: ScanType; updates: AttendanceUpdate[] } | { result: 'already' | 'not_checked_in' }

const MINUTE = 60_000
/** Rund um das Schichtende (siehe oben). Bis zu diesem Abstand gelten zwei Schichten auch als direkt hintereinander. */
const CHANGEOVER_MS = CHANGEOVER_MINUTES * MINUTE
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
  return byStart(list).findLast((a) => opensAt(list, a, earlyMinutes) <= at && at <= end(a) + LATE_CHECK_OUT_MS)
}

/** Ab wann ein Scan zu einer Schicht gehört: vorher gehört er noch zu der davor. */
function opensAt(list: Attendance[], target: Attendance, earlyMinutes: number): number {
  const before = byStart(list).findLast((a) => start(a) < start(target))
  const early = start(target) - earlyMinutes * MINUTE
  if (!before) return early
  return follows(target, before) ? end(before) - CHANGEOVER_MS : Math.max(early, end(before) + CHANGEOVER_MS)
}

/**
 * Ab wann der Check-in von Hand geht: so früh wie mit einem Scan. Ist die Person aus der Schicht davor schon ausgetragen,
 * gilt nur der normale Vorlauf.
 */
export function checkInOpensAt(list: Attendance[], target: Attendance, earlyMinutes: number): number {
  const open = list.filter((a) => !a.checkedOutAt || a.id === target.id)
  return opensAt(open, target, earlyMinutes)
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
    return target.checkedInAt ? { result: 'already' } : checkIn(list, target, now < end(target) ? now : start(target))
  }
  if (target.checkedOutAt) return { result: 'already' }
  if (target.checkedInAt) return checkOut(list, target, now)
  // Anders als der Scan am Ende belegt der Eintrag nur diese Schicht. Eine davor ohne Check-in bleibt offen.
  const before = openBefore(list, target).filter((a) => a.checkedInAt)
  const [previous] = chainBefore(list, target)
  const from = Math.max(start(target), Date.parse(previous?.checkedOutAt ?? target.startsAt))
  const present = { ...target, checkedInAt: iso(from) }
  return {
    result: 'check_out',
    updates: [...before.map((a) => close(list, a, start(target))), close(list, present, now)],
  }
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
  const updates: AttendanceUpdate[] = before.filter((a) => a.checkedInAt).map((a) => close(list, a, from))
  // Kommt der Scan verspätet an, kann die Schicht davor schon mit einer späteren Zeit beendet sein.
  const closed = chainBefore(list, target)[before.length]
  if (closed?.checkedOutAt && Date.parse(closed.checkedOutAt) > from) updates.push(close(list, closed, from))
  // Aus demselben Grund kann die Person für eine Schicht danach schon eingecheckt sein.
  const present = { ...target, checkedInAt: iso(from) }
  const next = nextCheckIn(list, target, from)
  if (!present.checkedOutAt && next !== undefined) {
    const after = byStart(list).find((a) => start(a) > start(target))
    // Auch dann gilt für die Schicht direkt danach: Mehr Zeit als beim Wechsel üblich heißt, die Person ist geblieben.
    const late = after?.checkedInAt && next > end(target) + CHANGEOVER_MS ? after : undefined
    if (late) updates.push({ id: late.id, checkedInAt: iso(start(late)), checkedOutAt: late.checkedOutAt })
    present.checkedOutAt = close(list, present, late ? start(late) : next).checkedOutAt
  }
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

/** Erster Check-in in den Schichten direkt nach `target`, wenn er nach `since` liegt */
function nextCheckIn(list: Attendance[], target: Attendance, since: number): number | undefined {
  let last = target
  for (const a of byStart(list)) {
    if (start(a) <= start(last)) continue
    if (!follows(a, last)) return undefined
    const at = a.checkedInAt ? Date.parse(a.checkedInAt) : undefined
    if (at !== undefined) return at > since ? at : undefined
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
  const from = Date.parse(checkedInAt)
  const latest = at <= end(a) + CHANGEOVER_MS ? at : end(a)
  const checkedOutAt = Math.max(Math.min(latest, nextCheckIn(list, a, from) ?? latest), from)
  return { id: a.id, checkedInAt, checkedOutAt: iso(checkedOutAt) }
}
