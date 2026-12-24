import { FESTIVAL_TIME_ZONE } from '@roa/shared'

// Alle Zeiten in der Zeitzone des Festivals, unabhängig von der Einstellung des Geräts.
const tz = { timeZone: FESTIVAL_TIME_ZONE }
const timeFmt = new Intl.DateTimeFormat('de-DE', { ...tz, hour: '2-digit', minute: '2-digit' })
const dayFmt = new Intl.DateTimeFormat('de-DE', { ...tz, weekday: 'short', day: '2-digit', month: '2-digit' })
const longDayFmt = new Intl.DateTimeFormat('de-DE', { ...tz, weekday: 'long', day: 'numeric', month: 'long' })
const dateFmt = new Intl.DateTimeFormat('de-DE', { ...tz, day: 'numeric', month: 'long', year: 'numeric' })
const dateTimeFmt = new Intl.DateTimeFormat('de-DE', {
  ...tz,
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})
const keyFmt = new Intl.DateTimeFormat('en-CA', { ...tz, year: 'numeric', month: '2-digit', day: '2-digit' })

const d = (v: string | Date) => (typeof v === 'string' ? new Date(v) : v)

export const formatTime = (v: string | Date) => timeFmt.format(d(v))
export const formatDay = (v: string | Date) => dayFmt.format(d(v))
export const formatLongDay = (v: string | Date) => longDayFmt.format(d(v))
export const formatDateTime = (v: string | Date) => dateTimeFmt.format(d(v))
/** Tag im Format YYYY-MM-DD in der Festival-Zeitzone, z. B. zum Gruppieren. */
export const dayKey = (v: string | Date) => keyFmt.format(d(v))

/** Datum ohne Uhrzeit (YYYY-MM-DD aus der Datenbank), ohne Verschiebung durch Zeitzonen. */
export function formatDate(isoDate: string): string {
  const [y, m, day] = isoDate.split('-').map(Number)
  return dateFmt.format(new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, day ?? 1, 12)))
}

/** z. B. „18:00–22:00“ */
export const formatTimeRange = (start: string, end: string) => `${formatTime(start)}–${formatTime(end)}`

export function formatPrice(cents: number): string {
  return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(cents / 100)
}

/**
 * Wandelt Tag (YYYY-MM-DD) und Uhrzeit (HH:MM) in der Festival-Zeitzone in einen ISO-Zeitpunkt um.
 * Berücksichtigt Sommer- und Winterzeit über den Versatz, den Intl für diesen Tag meldet.
 */
export function zonedToIso(day: string, time: string): string {
  const [y, m, dd] = day.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  const guess = Date.UTC(y ?? 1970, (m ?? 1) - 1, dd ?? 1, hh ?? 0, mm ?? 0)
  const offsetAt = (ms: number) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      ...tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(new Date(ms))
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value)
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'))
    return asUtc - ms
  }
  const first = guess - offsetAt(guess)
  return new Date(guess - offsetAt(first)).toISOString()
}

/** Adresse zum Anrufen. In „+49 (0) 7264 …“ gilt die eingeklammerte Null nur ohne die Landesvorwahl. */
export function telHref(phone: string): string {
  return `tel:${phone.replace(/^(\s*(?:\+|00)[^(]*)\(0\)/, '$1').replace(/[^+\d]/g, '')}`
}
