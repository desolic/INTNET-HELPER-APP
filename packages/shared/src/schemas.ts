import { z } from 'zod'
import {
  AVAILABILITY_KINDS,
  HELPER_QR_PATTERN,
  INFO_AUDIENCES,
  MAX_SHIFT_MINUTES,
  NEWS_AUDIENCES,
  NOTIFY_EMAIL_MODES,
  PASSWORD_MIN_LENGTH,
  SCAN_TYPES,
  SHIFT_KINDS,
  TSHIRT_SIZES,
} from './constants.js'

const trimmed = (max: number) => z.string().trim().min(1).max(max)
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional()

export const isoDateTime = z.iso.datetime({ offset: true })
export const isoDate = z.iso.date()

const currentYear = new Date().getUTCFullYear()

/**
 * Eine Zeile ohne Steuerzeichen: keine Zeilenumbrüche, Tabulatoren oder Zeilentrenner (U+2028, U+2029).
 * Der Name steht in Listen und Mitteilungen neben festem Text und soll dort keinen eigenen Absatz bilden können.
 */
const singleLine = (max: number) => trimmed(max).regex(/^[^\p{Cc}\u2028\u2029]+$/u)

/** Felder des Helferprofils (LH-F-01). */
export const profileFields = {
  displayName: singleLine(100),
  phone: z
    .string()
    .trim()
    .min(5)
    .max(30)
    .regex(/^[+0-9 ()/-]+$/),
  tshirtSize: z.enum(TSHIRT_SIZES),
  birthYear: z
    .number()
    .int()
    .min(currentYear - 100)
    .max(currentYear - 10),
  experience: optionalText(2000),
}

export const registerSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(PASSWORD_MIN_LENGTH).max(200),
  ...profileFields,
  preferredAreaIds: z.array(z.number().int().positive()).max(50).default([]),
  acceptPrivacy: z.literal(true),
})
export type RegisterInput = z.infer<typeof registerSchema>

export const loginSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(200),
})
export type LoginInput = z.infer<typeof loginSchema>

export const passwordResetRequestSchema = z.object({ email: z.email().max(254) })
export const passwordResetConfirmSchema = z.object({
  token: z.string().min(20).max(200),
  password: z.string().min(PASSWORD_MIN_LENGTH).max(200),
})

export const profileUpdateSchema = z.object({
  displayName: profileFields.displayName.optional(),
  phone: profileFields.phone.optional(),
  tshirtSize: profileFields.tshirtSize.optional(),
  birthYear: profileFields.birthYear.optional(),
  experience: profileFields.experience,
  notifyEmail: z.enum(NOTIFY_EMAIL_MODES).optional(),
})
export type ProfileUpdateInput = z.infer<typeof profileUpdateSchema>

export const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(PASSWORD_MIN_LENGTH).max(200),
})

const timeRange = z
  .object({ startsAt: isoDateTime, endsAt: isoDateTime })
  .refine((r) => new Date(r.endsAt) > new Date(r.startsAt), {
    message: 'endsAt must be after startsAt',
    path: ['endsAt'],
  })

export const availabilitySchema = z.object({
  slots: z.array(timeRange.and(z.object({ kind: z.enum(AVAILABILITY_KINDS) }))).max(100),
})
export type AvailabilityInput = z.infer<typeof availabilitySchema>

export const preferencesSchema = z.object({
  areaIds: z.array(z.number().int().positive()).max(50),
})

export const festivalSchema = z
  .object({
    year: z.number().int().min(2000).max(2100),
    name: trimmed(200),
    startsOn: isoDate,
    endsOn: isoDate,
    signupOpensAt: isoDateTime.nullable().optional(),
  })
  .refine((f) => f.endsOn >= f.startsOn, { message: 'endsOn must not be before startsOn', path: ['endsOn'] })
export type FestivalInput = z.infer<typeof festivalSchema>

export const areaSchema = z.object({
  name: trimmed(100),
  description: optionalText(4000),
  meetingPoint: optionalText(500),
  contactInfo: optionalText(1000),
  minAge: z.number().int().min(0).max(99).nullable().optional(),
  sortOrder: z.number().int().min(0).max(10000).default(0),
})
export type AreaInput = z.infer<typeof areaSchema>

export const shiftSchema = z
  .object({
    areaId: z.number().int().positive(),
    title: optionalText(100),
    kind: z.enum(SHIFT_KINDS).default('regular'),
    startsAt: isoDateTime,
    endsAt: isoDateTime,
    capacity: z.number().int().min(0).max(1000),
    /** Soll-Besetzung laut Personalschlüssel (LH-F-27). Fehlt der Wert, gilt die Zahl der Plätze. */
    requiredCount: z.number().int().min(0).max(1000).nullable().optional(),
    minAge: z.number().int().min(0).max(99).nullable().optional(),
    requiresApproval: z.boolean().default(false),
    notes: optionalText(2000),
  })
  .refine((s) => new Date(s.endsAt) > new Date(s.startsAt), {
    message: 'endsAt must be after startsAt',
    path: ['endsAt'],
  })
  .refine((s) => new Date(s.endsAt).getTime() - new Date(s.startsAt).getTime() <= MAX_SHIFT_MINUTES * 60_000, {
    message: `a shift lasts at most ${MAX_SHIFT_MINUTES} minutes`,
    path: ['endsAt'],
  })
export type ShiftInput = z.infer<typeof shiftSchema>

export const newsSchema = z
  .object({
    title: trimmed(200),
    body: trimmed(10000),
    audience: z.enum(NEWS_AUDIENCES),
    areaId: z.number().int().positive().nullable().optional(),
    sendPush: z.boolean().default(false),
  })
  .refine((n) => n.audience !== 'area' || n.areaId != null, { message: 'areaId required', path: ['areaId'] })
export type NewsInput = z.infer<typeof newsSchema>

export const infoPageSchema = z.object({
  audience: z.enum(INFO_AUDIENCES),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9-]+$/),
  title: trimmed(200),
  body: trimmed(20000),
  sortOrder: z.number().int().min(0).max(10000).default(0),
})
export type InfoPageInput = z.infer<typeof infoPageSchema>

export const stageSchema = z.object({ name: trimmed(100), sortOrder: z.number().int().min(0).max(10000).default(0) })

export const performanceSchema = z
  .object({
    stageId: z.number().int().positive(),
    artistName: trimmed(200),
    description: optionalText(4000),
    startsAt: isoDateTime,
    endsAt: isoDateTime,
  })
  .refine((p) => new Date(p.endsAt) > new Date(p.startsAt), {
    message: 'endsAt must be after startsAt',
    path: ['endsAt'],
  })

export const barSchema = z.object({
  name: trimmed(100),
  description: optionalText(2000),
  locationHint: optionalText(500),
  sortOrder: z.number().int().min(0).max(10000).default(0),
})

export const barOpeningSchema = z
  .object({ startsAt: isoDateTime, endsAt: isoDateTime })
  .refine((o) => new Date(o.endsAt) > new Date(o.startsAt), {
    message: 'endsAt must be after startsAt',
    path: ['endsAt'],
  })

export const drinkSchema = z.object({
  /** null = an allen Bars erhältlich */
  barId: z.number().int().positive().nullable().optional(),
  category: trimmed(100),
  name: trimmed(200),
  size: optionalText(50),
  priceCents: z.number().int().min(0).max(100000),
  available: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(10000).default(0),
})

/** Freigabe einer Eintragung durch die Bereichsleitung (LH-F-14): freigeben, ablehnen oder mit null die Freigabe zurücknehmen. */
export const decisionSchema = z.object({ approve: z.boolean().nullable() })
export type DecisionInput = z.infer<typeof decisionSchema>

/** Check-in bzw. Schichtende von Hand. `undo` nimmt den Eintrag zurück. */
export const attendanceSchema = z.object({ type: z.enum(SCAN_TYPES), undo: z.boolean().default(false) })
export type AttendanceInput = z.input<typeof attendanceSchema>

/**
 * Scan durch die Bereichsleitung (LH-F-30, LH-F-40). Ob er Check-in oder Schichtende bedeutet, entscheidet der Server.
 */
export const scanSchema = z.object({
  /** Kennung des Scans vom Gerät. Mit derselben Kennung zählt ein wiederholt gesendeter Scan nur einmal. */
  clientId: z.uuid(),
  /** Konto, das gescannt hat. Hat sich inzwischen jemand anderes angemeldet, zählt der Scan nicht für diese Person. */
  accountId: z.uuid(),
  qrPayload: z.string().regex(HELPER_QR_PATTERN),
  areaId: z.number().int().positive(),
  /**
   * Alter des Scans beim Absenden, höchstens ein Tag. Ohne Verbindung sendet die App ihn später. Kein Zeitpunkt, weil die
   * Uhr des Geräts falsch gehen kann.
   */
  ageSeconds: z.number().int().min(0).max(86_400),
})
export type ScanInput = z.infer<typeof scanSchema>

export const pushSubscriptionSchema = z.object({
  endpoint: z.url().max(2000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
})
