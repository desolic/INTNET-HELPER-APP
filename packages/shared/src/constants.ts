/** Alle Zeiten werden in dieser Zeitzone angezeigt, unabhängig von der Einstellung des Geräts. */
export const FESTIVAL_TIME_ZONE = 'Europe/Berlin'

export const TSHIRT_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'] as const
export type TshirtSize = (typeof TSHIRT_SIZES)[number]

/** Art einer Schicht: reguläre Festivalschicht oder Auf- bzw. Abbau (LH-F-16). */
export const SHIFT_KINDS = ['regular', 'setup', 'teardown'] as const
export type ShiftKind = (typeof SHIFT_KINDS)[number]

/** Eine Schicht dauert höchstens 2 Stunden (Vorgabe vom 11.12.2026, LH-F-17). Gilt auch für Auf- und Abbau. */
export const MAX_SHIFT_MINUTES = 120

/**
 * Schichtwechsel: In den letzten Minuten einer Schicht gehen die einen, und die nächsten kommen. Ab dann bedeutet ein Scan
 * das Schichtende (LH-F-30, LH-F-40).
 */
export const CHANGEOVER_MINUTES = 15

/**
 * Wie Schicht-Infos per E-Mail kommen (LH-F-52): `fallback` nur, wenn Push bei der Person nicht ankommt,
 * `always` immer zusätzlich zu Push.
 */
export const NOTIFY_EMAIL_MODES = ['fallback', 'always'] as const
export type NotifyEmailMode = (typeof NOTIFY_EMAIL_MODES)[number]

/** Art einer Verfügbarkeit: während des Festivals oder für Auf- bzw. Abbau (LH-F-02, LH-F-16). */
export const AVAILABILITY_KINDS = ['festival', 'setup', 'teardown'] as const
export type AvailabilityKind = (typeof AVAILABILITY_KINDS)[number]

export const ASSIGNMENT_STATUSES = ['pending_approval', 'confirmed', 'cancelled'] as const
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number]

/** Woher eine Einteilung stammt. */
export const ASSIGNMENT_SOURCES = ['self', 'proposal', 'emergency', 'orga'] as const
export type AssignmentSource = (typeof ASSIGNMENT_SOURCES)[number]

/** Was ein Scan oder ein Eintrag von Hand festhält: Check-in oder Schichtende (LH-F-30, LH-F-40). */
export const SCAN_TYPES = ['check_in', 'check_out'] as const
export type ScanType = (typeof SCAN_TYPES)[number]

export const NEWS_AUDIENCES = ['all', 'helpers', 'visitors', 'area'] as const
export type NewsAudience = (typeof NEWS_AUDIENCES)[number]

export const INFO_AUDIENCES = ['visitors', 'helpers'] as const
export type InfoAudience = (typeof INFO_AUDIENCES)[number]

export const PASSWORD_MIN_LENGTH = 10

/** Präfix im QR-Code eines Helfers. Danach folgt das persönliche, zufällige Token. */
export const HELPER_QR_PREFIX = 'ROA1:'
/** Vollständiger Inhalt: Präfix und Token aus 24 Zeichen (randomToken(18) auf dem Server) */
export const HELPER_QR_PATTERN = /^ROA1:[\w-]{24}$/

/**
 * Fehlercodes der API. Die Oberfläche übersetzt sie (LH-NF-07), der Server liefert keine fertigen Texte.
 */
export const ERROR_CODES = [
  'validation_failed',
  'unauthorized',
  'forbidden',
  'not_found',
  'conflict',
  'rate_limited',
  'push_endpoint_not_allowed',
  'push_endpoint_gone',
  'push_not_configured',
  'invalid_credentials',
  'email_taken',
  'shift_full',
  'shift_overlap',
  'shift_too_young',
  'shift_in_past',
  'already_signed_up',
  'signup_closed',
  'no_active_festival',
  'invalid_token',
  'qr_unknown',
  'no_matching_assignment',
  'assignment_not_approved',
  'not_checked_in',
  'too_early',
  'newer_entry',
  'already_decided',
  'internal_error',
] as const
export type ErrorCode = (typeof ERROR_CODES)[number]
