import { describe, expect, it } from 'vitest'
import { festivalDay, minimumAgeInYear, overlaps } from './time.js'

describe('minimumAgeInYear', () => {
  it('rechnet vorsichtig mit dem kleineren möglichen Alter', () => {
    expect(minimumAgeInYear(2009, 2027)).toBe(17)
    expect(minimumAgeInYear(2008, 2027)).toBe(18)
  })
})

describe('festivalDay', () => {
  it('nutzt die Festival-Zeitzone statt UTC', () => {
    // 23:30 UTC am 14.08. ist in Berlin (MESZ) schon der 15.08.
    expect(festivalDay('2027-08-14T23:30:00Z')).toBe('2027-08-15')
    expect(festivalDay('2027-08-14T21:59:00Z')).toBe('2027-08-14')
  })
})

describe('overlaps', () => {
  const d = (h: number) => new Date(Date.UTC(2027, 7, 14, h))
  it('erkennt Überschneidungen', () => {
    expect(overlaps(d(10), d(14), d(13), d(18))).toBe(true)
  })
  it('wertet aneinandergrenzende Schichten nicht als Überschneidung', () => {
    expect(overlaps(d(10), d(14), d(14), d(18))).toBe(false)
  })
})
