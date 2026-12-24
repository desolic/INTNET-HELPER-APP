import { describe, expect, it } from 'vitest'
import { dayKey, formatDate, formatTime, telHref, zonedToIso } from './format'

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

describe('telHref', () => {
  it.each([
    ['0000 123-45', 'tel:000012345'],
    ['+49 (0) 000 / 123', 'tel:+49000123'],
    ['0049 (0)000 123', 'tel:0049000123'],
    [' +49(0)000123', 'tel:+49000123'],
    // Ohne Landesvorwahl gehört die Null dazu.
    ['(0) 000 123', 'tel:0000123'],
    ['(0000) 123', 'tel:0000123'],
  ])('wählt „%s“ richtig', (phone, href) => {
    expect(telHref(phone)).toBe(href)
  })
})
