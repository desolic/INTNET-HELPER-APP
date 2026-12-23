import { FESTIVAL_TIME_ZONE } from './constants.js'

/**
 * Mindestalter eines Helfers am Festival, vorsichtig gerechnet: Ohne Geburtsdatum ist nur das Geburtsjahr bekannt.
 * Wer im Festivaljahr erst noch Geburtstag hat, ist ein Jahr jünger. Deshalb zählt das kleinere der beiden möglichen Alter.
 */
export function minimumAgeInYear(birthYear: number, festivalYear: number): number {
  return festivalYear - birthYear - 1
}

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: FESTIVAL_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** Kalendertag (YYYY-MM-DD) eines Zeitpunkts in der Festival-Zeitzone. */
export function festivalDay(date: Date | string): string {
  return dayFormatter.format(typeof date === 'string' ? new Date(date) : date)
}

/** Überschneiden sich zwei halboffene Zeiträume [aStart, aEnd) und [bStart, bEnd)? */
export function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart < bEnd && bStart < aEnd
}
