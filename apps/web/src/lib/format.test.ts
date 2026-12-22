import { describe, expect, it } from 'vitest'
import { dayKey, formatDate, formatTime, zonedToIso } from './format'

describe('Zeitformatierung in der Festival-Zeitzone', () => {
  it('zeigt Berliner Zeit', () => {
    expect(formatTime('2027-08-14T16:00:00Z')).toBe('18:00')
    expect(dayKey('2027-08-14T22:30:00Z')).toBe('2027-08-15')
  })
  it('verschiebt reine Datumsangaben nicht', () => {
    expect(formatDate('2027-08-13')).toBe('13. August 2027')
  })
  it('rechnet Ortszeit in UTC um, im Sommer und im Winter', () => {
    expect(zonedToIso('2027-08-14', '18:00')).toBe('2027-08-14T16:00:00.000Z')
    expect(zonedToIso('2027-01-14', '18:00')).toBe('2027-01-14T17:00:00.000Z')
  })
})
