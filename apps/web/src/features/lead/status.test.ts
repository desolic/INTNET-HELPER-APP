import { describe, expect, it } from 'vitest'
import type { QueuedScan } from '../../api/scan-queue'
import type { LeadArea, LeadAssignment, LeadShift } from '../../api/types'
import { countStaff, groupShifts, presence } from './status'

const iso = (time: string) => `2027-08-13T${time}:00.000Z`
const ms = (time: string) => Date.parse(iso(time))

const person = (values: Partial<LeadAssignment> = {}): LeadAssignment => ({
  id: 'p1',
  status: 'confirmed',
  displayName: 'Testhelfer',
  phone: '+49 000 0000000',
  experience: null,
  checkedInAt: null,
  checkedOutAt: null,
  continuing: false,
  qrHash: 'hash',
  ...values,
})
/** Schicht aus den Uhrzeiten, z. B. „16:00-18:00“ */
function shift(times: string, assignments: LeadAssignment[] = []): LeadShift {
  const [from = '', to = ''] = times.split('-')
  const base = { id: ms(from), title: null, kind: 'regular' as const, capacity: 5, requiredCount: 5 }
  return { ...base, startsAt: iso(from), endsAt: iso(to), assignments }
}
const area = (loadedAt: string): LeadArea => ({
  area: { id: 1, name: 'Bar' },
  now: iso(loadedAt),
  earlyMinutes: 60,
  toleranceMinutes: 10,
  shifts: [],
})
const waiting = (time: string, qrHash = 'hash') => [{ qrHash, scannedAt: ms(time) } as QueuedScan]

describe('presence', () => {
  const s = shift('16:00-18:00')
  it.each([
    ['vor Beginn', '15:59', person(), 'expected'],
    ['in der Frist', '16:09', person(), 'late'],
    ['nach der Frist (LH-F-31)', '16:10', person(), 'missing'],
    ['vor Beginn eingecheckt', '15:50', person({ checkedInAt: iso('15:50') }), 'here'],
    ['gegangen', '18:05', person({ checkedInAt: iso('15:50'), checkedOutAt: iso('18:00') }), 'done'],
    ['aus der Schicht davor, vor Beginn', '15:59', person({ continuing: true }), 'expected'],
    ['aus der Schicht davor, unbestätigt', '16:30', person({ continuing: true }), 'continuing'],
    ['ohne Freigabe', '16:30', person({ status: 'pending_approval' }), 'pending'],
  ])('%s', (_name, loadedAt, p, expected) => {
    expect(presence(p, s, area(loadedAt))).toBe(expected)
  })

  it('zeigt eigene Scans, die der Server noch nicht kennt', () => {
    expect(presence(person(), s, area('16:30'), waiting('15:00'))).toBe('scanned')
    expect(presence(person(), s, area('16:30'), waiting('15:00', 'andere'))).toBe('missing')
    // Ein Scan für eine Schicht davor oder danach
    expect(presence(person(), s, area('16:30'), waiting('14:59'))).toBe('missing')
    expect(presence(person(), s, area('19:30'), waiting('18:30'))).toBe('missing')
    // Was der Server schon weiß, gilt weiter.
    expect(presence(person({ checkedInAt: iso('15:50') }), s, area('16:30'), waiting('17:50'))).toBe('here')
  })
})

describe('countStaff', () => {
  const people = [
    person({ checkedInAt: iso('16:00') }),
    person({ checkedInAt: iso('16:00'), checkedOutAt: iso('17:00') }),
    person({ continuing: true }),
    person(),
    person({ status: 'pending_approval' }),
  ]
  it('zählt vor Beginn die Eingeteilten, danach die Anwesenden', () => {
    const s = shift('16:00-18:00', people)
    expect(countStaff(s, area('15:00'), ms('15:00'))).toEqual({ started: false, staff: 4, unconfirmed: 0 })
    expect(countStaff(s, area('17:30'), ms('17:30'))).toEqual({ started: true, staff: 2, unconfirmed: 1 })
  })
})

describe('groupShifts', () => {
  const list = [
    shift('12:00-14:00'),
    shift('14:00-16:00', [person({ checkedInAt: iso('14:00') })]),
    shift('16:00-18:00'),
    shift('18:00-20:00'),
    shift('20:00-22:00'),
  ]
  const times = (now: string) =>
    Object.fromEntries(
      Object.entries(groupShifts(list, ms(now))).map(([k, v]) => [
        k,
        (v as LeadShift[]).map((s) => s.startsAt.slice(11, 13)),
      ]),
    )

  it('teilt nach Uhrzeit auf, Vergangenes neueste zuerst', () => {
    expect(times('17:00')).toEqual({ now: ['16'], next: ['18'], later: ['20'], past: ['14', '12'] })
    expect(times('11:00')).toEqual({ now: [], next: ['12'], later: ['14', '16', '18', '20'], past: [] })
    expect(times('23:00')).toEqual({ now: [], next: [], later: [], past: ['20', '18', '16', '14', '12'] })
  })

  it('zeigt eine beendete Schicht noch 30 Minuten, wenn jemand ohne Schichtende da ist', () => {
    expect(times('16:29')).toMatchObject({ now: ['14', '16'], past: ['12'] })
    expect(times('16:30')).toMatchObject({ now: ['16'], past: ['14', '12'] })
  })
})
