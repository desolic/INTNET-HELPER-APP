import { FESTIVAL_TIME_ZONE } from '@roa/shared'
import type { PushMessage } from '../../lib/push.js'

export const NOTIFICATION_KINDS = [
  'shift_reminder',
  'assignment_added',
  'assignment_approved',
  'assignment_rejected',
  'assignment_reopened',
  'assignment_cancelled',
  'test',
] as const
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number]

/**
 * Angaben zur Schicht, wie sie beim Ereignis waren. Damit lässt sich „ausgetragen“ oder „nicht bestätigt“ auch noch
 * verschicken, wenn die Schicht gelöscht wurde. Erinnerung, Einteilung, Freigabe und deren Rücknahme nehmen dagegen
 * beim Zustellen den aktuellen Stand (currentData in service.ts).
 */
export interface ShiftSnapshot {
  assignmentId: string
  shiftId: number
  areaName: string
  shiftTitle: string | null
  startsAt: string
  endsAt: string
  meetingPoint: string | null
  /** Nur bei assignment_added: wer eingeteilt hat */
  source?: 'self' | 'proposal' | 'emergency' | 'orga'
  /** Nur bei assignment_approved: zu welcher Entscheidung die Nachricht gehört */
  decidedAt?: string | null
}

/**
 * Warum eine Benachrichtigung (auch) per E-Mail kommt (LH-F-52):
 * - always: Die Person will Schicht-Infos immer auch per E-Mail.
 * - urgent: Notfall-Einteilung, Push und E-Mail gehen zusammen raus.
 * - short_notice: Bis zum Schichtbeginn oder bis zum Ablauf der Benachrichtigung bleibt zu wenig Zeit, um auf die
 *   Bestätigung zu warten.
 * - push_not_accepted: kein Push-Abo, oder kein Push-Dienst hat die Nachricht angenommen.
 * - push_unreliable: Die Geräte haben zuletzt mehrfach nicht bestätigt, oder der Push-Dienst hat die Frist gekürzt.
 * - no_ack: Push angenommen, aber bis zur Frist hat kein Gerät bestätigt.
 */
export const EMAIL_REASONS = [
  'always',
  'urgent',
  'short_notice',
  'push_not_accepted',
  'push_unreliable',
  'no_ack',
] as const
export type EmailReason = (typeof EMAIL_REASONS)[number]

export interface RenderContext {
  publicUrl: string
}

export interface RenderedNotification {
  push: PushMessage
  /** Die E-Mail nennt den Grund, aus dem sie kommt. Er steht erst nach dem Push-Versuch fest. */
  mail: (reason: EmailReason) => { subject: string; text: string }
}

const dayFormat = new Intl.DateTimeFormat('de-DE', {
  timeZone: FESTIVAL_TIME_ZONE,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})
const shortDayFormat = new Intl.DateTimeFormat('de-DE', {
  timeZone: FESTIVAL_TIME_ZONE,
  weekday: 'short',
  day: '2-digit',
  month: '2-digit',
})
const timeFormat = new Intl.DateTimeFormat('de-DE', {
  timeZone: FESTIVAL_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
})

/** z. B. „Freitag, 13. August 2027, 18:00–20:00 Uhr“ */
export function formatShiftTime(startsAt: string, endsAt: string): string {
  const start = new Date(startsAt)
  return `${dayFormat.format(start)}, ${timeFormat.format(start)}–${timeFormat.format(new Date(endsAt))} Uhr`
}

/** z. B. „Fr., 13.08. 18:00 Uhr“ */
function formatShortStart(startsAt: string): string {
  const start = new Date(startsAt)
  return `${shortDayFormat.format(start)} ${timeFormat.format(start)} Uhr`
}

function shiftLabel(s: ShiftSnapshot): string {
  return s.shiftTitle ? `${s.areaName} – ${s.shiftTitle}` : s.areaName
}

function shiftBlock(s: ShiftSnapshot): string {
  const lines = [shiftLabel(s), formatShiftTime(s.startsAt, s.endsAt)]
  if (s.meetingPoint) lines.push(`Treffpunkt: ${s.meetingPoint}`)
  return lines.join('\n')
}

function link(ctx: RenderContext, path: string): string {
  return `${ctx.publicUrl.replace(/\/$/, '')}${path}`
}

/** Der Halbsatz nach „Du bekommst diese E-Mail, weil …“. */
function reasonText(kind: NotificationKind, reason: EmailReason): string {
  switch (reason) {
    case 'always':
      return 'du in deinem Profil eingestellt hast, Schicht-Infos immer auch per E-Mail zu bekommen'
    case 'urgent':
      return 'dringende Einteilungen immer auch per E-Mail kommen'
    case 'short_notice':
      // Bei Erinnerungen geht es immer um den Schichtbeginn. Die übrigen Nachrichten gehen auch nach dem Beginn noch
      // raus, dann zählt die Zeit bis zum Schichtende.
      return kind === 'shift_reminder'
        ? 'bis zum Schichtbeginn zu wenig Zeit bleibt, um auf die Empfangsbestätigung deines Geräts zu warten'
        : 'zu wenig Zeit bleibt, um auf die Empfangsbestätigung deines Geräts zu warten'
    case 'push_not_accepted':
    case 'push_unreliable':
    case 'no_ack':
      return 'auf deinem Gerät keine Push-Mitteilungen eingerichtet sind oder sie nicht zugestellt werden konnten'
  }
}

/**
 * Die Anrede nennt keinen Namen: Der Anzeigename ist frei wählbar, und die E-Mail-Adresse eines Kontos ist nicht
 * bestätigt. Mit Namen ließe sich über ein Konto mit fremder Adresse ein beliebiger Text im Namen des Absenders
 * verschicken.
 */
function mailText(ctx: RenderContext, kind: NotificationKind, reason: EmailReason, body: string): string {
  return [
    'Hallo,',
    '',
    body,
    '',
    '-- ',
    'Helfer-App Römersee Open Air',
    `Du bekommst diese E-Mail, weil ${reasonText(kind, reason)}.`,
    `Einstellungen: ${link(ctx, '/helfer/profil')}`,
  ].join('\n')
}

interface Parts {
  push: PushMessage
  subject: string
  /** Text der E-Mail zwischen Anrede und Fußzeile */
  body: string
}

function parts(kind: NotificationKind, data: ShiftSnapshot | Record<string, never>, ctx: RenderContext): Parts {
  if (kind === 'test') {
    return {
      push: { title: 'Test-Benachrichtigung', body: 'Push funktioniert auf diesem Gerät.', url: '/helfer/profil' },
      subject: 'Test-Benachrichtigung der Helfer-App',
      body:
        'das ist die Test-Benachrichtigung, die du in der Helfer-App angefordert hast. ' +
        'Schicht-Infos wie Erinnerungen und Änderungen erreichen dich auf diesem Weg.',
    }
  }

  const s = data as ShiftSnapshot
  const myShifts = link(ctx, '/helfer')
  const plan = link(ctx, '/helfer/schichten')
  const tag = `assignment-${s.assignmentId}`

  switch (kind) {
    case 'shift_reminder':
      return {
        push: {
          title: `Deine Schicht beginnt bald: ${s.areaName}`,
          body: `${formatShortStart(s.startsAt)}${s.meetingPoint ? `, Treffpunkt: ${s.meetingPoint}` : ''}`,
          url: '/helfer',
          tag,
        },
        subject: `Erinnerung: deine Schicht ${formatShortStart(s.startsAt)} (${s.areaName})`,
        body:
          `deine Schicht beginnt bald:\n\n${shiftBlock(s)}\n\n` +
          `Du kannst doch nicht? Dann trag dich bitte so früh wie möglich in der App aus, damit jemand einspringen kann:\n${myShifts}`,
      }
    case 'assignment_added': {
      const urgent = s.source === 'emergency'
      return {
        push: {
          title: urgent ? `Dringend: Du bist eingeteilt (${s.areaName})` : `Du bist eingeteilt: ${s.areaName}`,
          body: formatShortStart(s.startsAt),
          url: '/helfer',
          tag,
        },
        subject: urgent
          ? `Dringend: Du bist für eine Schicht eingeteilt (${s.areaName}, ${formatShortStart(s.startsAt)})`
          : `Du bist für eine Schicht eingeteilt (${s.areaName}, ${formatShortStart(s.startsAt)})`,
        body:
          `du bist für diese Schicht eingeteilt:\n\n${shiftBlock(s)}\n\n` +
          `Passt das nicht? Dann trag dich bitte so früh wie möglich in der App aus:\n${myShifts}`,
      }
    }
    case 'assignment_approved':
      return {
        push: { title: `Schicht bestätigt: ${s.areaName}`, body: formatShortStart(s.startsAt), url: '/helfer', tag },
        subject: `Deine Schicht ist bestätigt (${s.areaName}, ${formatShortStart(s.startsAt)})`,
        body: `die Bereichsleitung hat deine Eintragung bestätigt:\n\n${shiftBlock(s)}\n\n${myShifts}`,
      }
    case 'assignment_rejected':
      return {
        push: {
          title: `Nicht bestätigt: ${s.areaName}`,
          body: `${formatShortStart(s.startsAt)}. Im Schichtplan findest du andere freie Schichten.`,
          url: '/helfer/schichten',
          tag,
        },
        subject: `Deine Eintragung wurde nicht bestätigt (${s.areaName}, ${formatShortStart(s.startsAt)})`,
        body:
          `die Bereichsleitung hat deine Eintragung für diese Schicht nicht bestätigt:\n\n${shiftBlock(s)}\n\n` +
          `Im Schichtplan findest du andere freie Schichten:\n${plan}`,
      }
    case 'assignment_reopened':
      return {
        push: {
          title: `Doch noch nicht bestätigt: ${s.areaName}`,
          body: `${formatShortStart(s.startsAt)}. Die Bereichsleitung entscheidet noch.`,
          url: '/helfer',
          tag,
        },
        subject: `Deine Schicht ist doch noch nicht bestätigt (${s.areaName}, ${formatShortStart(s.startsAt)})`,
        body:
          `die Bereichsleitung hat die Bestätigung für diese Schicht zurückgenommen und entscheidet noch:\n\n${shiftBlock(s)}\n\n` +
          `Du bekommst wieder eine Nachricht, sobald sie entschieden hat. Deine Schichten:\n${myShifts}`,
      }
    case 'assignment_cancelled':
      return {
        push: { title: `Ausgetragen: ${s.areaName}`, body: formatShortStart(s.startsAt), url: '/helfer', tag },
        subject: `Du bist aus einer Schicht ausgetragen (${s.areaName}, ${formatShortStart(s.startsAt)})`,
        body:
          `du bist aus dieser Schicht ausgetragen worden:\n\n${shiftBlock(s)}\n\n` +
          `Bei Fragen wende dich bitte an die Bereichsleitung. Deine Schichten:\n${myShifts}`,
      }
  }
}

/** Formuliert eine Benachrichtigung für Push und E-Mail. Alle Zeiten in der Festival-Zeitzone. */
export function renderNotification(
  kind: NotificationKind,
  data: ShiftSnapshot | Record<string, never>,
  ctx: RenderContext,
): RenderedNotification {
  const { push, subject, body } = parts(kind, data, ctx)
  return { push, mail: (reason) => ({ subject, text: mailText(ctx, kind, reason, body) }) }
}
