import { describe, expect, it } from 'vitest'
import type { QueuedScan } from '../../api/scan-queue'
import type { LeadArea, LeadAssignment, LeadShift } from '../../api/types'
import { countStaff, groupShifts, possibleEntries, presence } from './status'

const iso = (time: string) => `2027-08-13T${time}:00.000Z`
const ms = (time: string) => Date.parse(iso(time))

/** Person in einer Schicht ab 16 Uhr */
const person = (values: Partial<LeadAssignment> = {}): LeadAssignment => ({
  id: 'p1',
  status: 'confirmed',
  displayName: 'Testhelfer',
  phone: '+49 000 0000000',
  experience: null,
  checkedInAt: null,
  checkedOutAt: null,
  checkInFrom: iso('15:00'),
  continuingFrom: null,
  qrHash: 'hash',
  ...values,
})
const here = person({ checkedInAt: iso('15:50') })
const left = (time: string) => person({ checkedInAt: iso('15:50'), checkedOutAt: iso(time) })
const stays = person({ checkInFrom: iso('15:45'), continuingFrom: 'davor' })
const pending = person({ status: 'pending_approval' })

/** Schicht aus den Uhrzeiten, z. B. „16:00-18:00“ */
function shift(times: string, assignments: LeadAssignment[] = []): LeadShift {
  const [from = '', to = ''] = times.split('-')
  const base = { id: ms(from), title: null, kind: 'regular' as const, capacity: 5, requiredCount: 5 }
  return { ...base, startsAt: iso(from), endsAt: iso(to), assignments }
}
const area = (loadedAt: string, toleranceMinutes = 10): LeadArea => ({
  area: { id: 1, name: 'Bar' },
  now: iso(loadedAt),
  toleranceMinutes,
  shifts: [],
})
const waiting = (time: string, qrHash = 'hash') => [{ qrHash, scannedAt: ms(time) } as QueuedScan]

describe('presence', () => {
  const s = shift('16:00-18:00')
  it.each([
    ['vor Beginn', '15:59', person(), 'expected'],
    ['in der Frist', '16:09', person(), 'late'],
    ['nach der Frist (LH-F-31)', '16:10', person(), 'missing'],
    ['vor Beginn eingecheckt', '15:50', here, 'here'],
    ['gegangen', '18:05', left('18:00'), 'done'],
    ['aus der Schicht davor, vor Beginn', '15:59', stays, 'expected'],
    ['aus der Schicht davor, in der Frist', '16:09', stays, 'continuing'],
    ['aus der Schicht davor, nach der Frist (LH-F-31)', '16:10', stays, 'unsure'],
    ['aus der Schicht davor, aber die Schicht ist vorbei', '18:00', stays, 'missing'],
    ['ohne Freigabe', '16:30', pending, 'pending'],
  ])('%s', (_name, loadedAt, p, expected) => {
    expect(presence(p, s, area(loadedAt))).toBe(expected)
  })

  it('richtet sich nach der Frist des Servers', () => {
    expect(presence(person(), s, area('16:19', 20))).toBe('late')
    expect(presence(person(), s, area('16:20', 20))).toBe('missing')
  })

  it('zeigt eigene Scans, die der Server noch nicht kennt', () => {
    expect(presence(person(), s, area('16:30'), waiting('15:00'))).toBe('scanned')
    expect(presence(person(), s, area('16:30'), waiting('15:00', 'andere'))).toBe('missing')
    // Ein Scan für eine Schicht davor oder danach
    expect(presence(person(), s, area('16:30'), waiting('14:59'))).toBe('missing')
    expect(presence(stays, s, area('16:30'), waiting('15:44'))).toBe('unsure')
    expect(presence(person(), s, area('19:30'), waiting('18:30'))).toBe('missing')
  })

  it('zeigt auch, wer beim Gehen schon gescannt ist', () => {
    expect(presence(here, s, area('16:30'), waiting('17:44'))).toBe('here')
    expect(presence(here, s, area('16:30'), waiting('17:45'))).toBe('scanned')
    // Was der Server schon weiß, gilt weiter.
    expect(presence(left('17:46'), s, area('17:50'), waiting('17:45'))).toBe('done')
  })
})

describe('countStaff (LH-F-80)', () => {
  const count = (people: LeadAssignment[], at: string, scans?: QueuedScan[]) =>
    countStaff(shift('16:00-18:00', people), area(at), ms(at), scans)

  it('zählt vor Beginn die Eingeteilten', () => {
    expect(count([person(), here, pending], '15:59')).toEqual({ phase: 'booked', staff: 2, unconfirmed: 0 })
  })

  it('zählt während der Schicht nur, wer da ist', () => {
    const people = [here, left('17:00'), left('17:44'), stays, person(), pending]
    expect(count(people, '17:30')).toEqual({ phase: 'present', staff: 1, unconfirmed: 1 })
    expect(count(people, '16:05').unconfirmed).toBe(1)
    expect(count([person()], '16:30', waiting('16:20')).staff).toBe(1)
  })

  it('zählt beim Schichtwechsel mit, wer schon ausgetragen ist', () => {
    expect(count([here, left('17:45')], '17:50')).toMatchObject({ phase: 'present', staff: 2 })
  })

  it('bleibt bei den Eingeteilten, solange die App nichts Neueres weiß', () => {
    const people = [person(), person({ qrHash: 'b' })]
    const offline = (at: string, list = people, scans?: QueuedScan[]) =>
      countStaff(shift('16:00-18:00', list), area('15:55'), ms(at), scans)
    expect(offline('16:20')).toMatchObject({ phase: 'booked', staff: 2 })
    expect(offline('18:10')).toMatchObject({ phase: 'booked', staff: 2 })
    // Wer hier gescannt ist oder schon vor Beginn da war, zählt.
    expect(offline('16:20', people, waiting('16:05'))).toMatchObject({ phase: 'present', staff: 1 })
    expect(offline('16:20', [here, person()])).toMatchObject({ phase: 'present', staff: 1 })
    expect(offline('18:10', [here, person()])).toMatchObject({ phase: 'werePresent', staff: 1 })
  })

  it('zählt nach der Schicht alle, die da waren', () => {
    expect(count([here, left('17:00'), person()], '18:00')).toEqual({ phase: 'werePresent', staff: 2, unconfirmed: 0 })
  })
})

describe('possibleEntries', () => {
  const s = shift('16:00-18:00')
  it.each([
    ['zu früh', '14:59', person(), []],
    ['ab dem Vorlauf', '15:00', person(), ['checkIn']],
    ['bis 15 Minuten vor dem Ende', '17:44', person(), ['checkIn']],
    ['danach nur noch die ganze Schicht', '17:45', person(), ['wasHere']],
    ['nach der Schicht', '23:00', person(), ['wasHere']],
    ['eingecheckt, vor Beginn', '15:59', here, ['undoCheckIn']],
    ['eingecheckt', '16:00', here, ['undoCheckIn', 'checkOut']],
    ['gegangen', '17:00', left('17:00'), ['undoCheckOut']],
    ['aus der Schicht davor, vor dem Wechsel', '15:44', stays, []],
    ['aus der Schicht davor, beim Wechsel', '15:45', stays, ['checkIn']],
    ['aus der Schicht davor, nach Beginn', '16:00', stays, ['left', 'checkIn']],
    ['aus der Schicht davor, am Ende', '17:45', stays, ['left', 'wasHere']],
    ['ohne Freigabe', '16:30', pending, []],
  ])('%s', (_name, now, p, expected) => {
    expect(possibleEntries(p, s, ms(now))).toEqual(expected)
  })
})

describe('groupShifts', () => {
  const list = [
    shift('12:00-14:00'),
    shift('14:00-16:00', [person()]),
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

  it('zeigt eine beendete Schicht noch 30 Minuten, wenn jemand eingeteilt war', () => {
    expect(times('16:29')).toMatchObject({ now: ['14', '16'], past: ['12'] })
    expect(times('16:30')).toMatchObject({ now: ['16'], past: ['14', '12'] })
    expect(times('18:00')).toMatchObject({ now: ['18'], past: ['16', '14', '12'] })
  })
})
