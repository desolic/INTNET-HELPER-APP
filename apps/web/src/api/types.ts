// Antworttypen der API. Sie spiegeln die DTOs des Servers (apps/server/src/modules/*).

import type { NotifyEmailMode, ScanType, ShiftKind } from '@roa/shared'

export interface Me {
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
  /** Geräte mit Push-Abo */
  pushDeviceCount: number
  createdAt: string
}

/** Ergebnis der Test-Benachrichtigung aus dem Profil */
export interface TestNotificationResult {
  push: 'sent' | 'no_subscription' | 'failed' | 'skipped' | null
  /** pending = Push angenommen, die Bestätigung des Geräts steht noch aus. Ohne sie folgt die E-Mail. */
  email: 'sent' | 'not_needed' | 'failed' | 'skipped' | 'retry' | 'pending'
}

export interface Festival {
  id: number
  year: number
  name: string
  startsOn: string
  endsOn: string
  signupOpensAt: string | null
  mapImagePath: string | null
}

export interface Area {
  id: number
  name: string
  description: string | null
  meetingPoint: string | null
  contactInfo: string | null
  minAge: number | null
  sortOrder: number
}

export interface Shift {
  id: number
  areaId: number
  areaName: string
  title: string | null
  kind: 'regular' | 'setup' | 'teardown'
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

export interface MyAssignment {
  id: string
  status: 'pending_approval' | 'confirmed'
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
    kind: 'regular' | 'setup' | 'teardown'
    startsAt: string
    endsAt: string
    notes: string | null
  }
}

/** Eingeteilte Person in der Ansicht der Bereichsleitung (LH-F-80) */
export interface LeadAssignment {
  id: string
  status: 'pending_approval' | 'confirmed'
  displayName: string
  /** Nur bei bestätigten Einteilungen und bis kurz nach der Schicht */
  phone: string | null
  /** Nur solange die Freigabe aussteht */
  experience: string | null
  checkedInAt: string | null
  checkedOutAt: string | null
  /** Ab wann der Check-in von Hand geht */
  checkInFrom: string
  /** Einteilung davor, aus der die Person laut letztem Eintrag noch da ist. Für diese Schicht ist sie nicht bestätigt. */
  continuingFrom: string | null
  /** SHA-256 des QR-Inhalts, damit der Scanner auch ohne Verbindung den Namen nennt */
  qrHash: string
}

export interface LeadShift {
  id: number
  title: string | null
  kind: ShiftKind
  startsAt: string
  endsAt: string
  capacity: number
  requiredCount: number
  assignments: LeadAssignment[]
}

export interface LeadArea {
  area: { id: number; name: string }
  /** Uhr des Servers beim Laden */
  now: string
  /** So viele Minuten nach Beginn gilt als fehlend, wer nicht eingecheckt ist (LH-F-31). */
  toleranceMinutes: number
  shifts: LeadShift[]
}

/** Antwort auf einen Scan. `action` ist null, wenn sich nichts geändert hat, z. B. bei einem doppelten Scan. */
export interface ScanResult {
  action: ScanType | null
  assignment: {
    id: string
    displayName: string
    title: string | null
    startsAt: string
    endsAt: string
    checkedInAt: string | null
    checkedOutAt: string | null
  }
}

export interface AvailabilitySlot {
  kind: 'festival' | 'setup' | 'teardown'
  startsAt: string
  endsAt: string
}
