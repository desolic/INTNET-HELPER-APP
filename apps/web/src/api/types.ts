// Antworttypen der API. Sie spiegeln die DTOs des Servers (apps/server/src/modules/*).

import type { NotifyEmailMode } from '@roa/shared'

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

export interface AvailabilitySlot {
  kind: 'festival' | 'setup' | 'teardown'
  startsAt: string
  endsAt: string
}
