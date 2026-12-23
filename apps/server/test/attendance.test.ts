import type { ScanType } from '@roa/shared'
import { describe, expect, it } from 'vitest'
import { type Attendance, isContinuing, planManual, planScan, scanTarget } from '../src/modules/lead/attendance.js'

/** Zeitpunkt am Festivalfreitag. Stunden ab 24 liegen am nächsten Tag. */
const at = (time: string) => {
  const [h = 0, m = 0] = time.split(':').map(Number)
  return Date.UTC(2027, 7, 13, h, m)
}
const iso = (time: string) => new Date(at(time)).toISOString()

/** Schicht mit den Stunden als Kennung, z. B. shift('16-18', '15:55') */
function shift(hours: string, checkedIn?: string, checkedOut?: string): Attendance {
  const [from = '', to = ''] = hours.split('-')
  return {
    id: hours,
    startsAt: iso(from),
    endsAt: iso(to),
    checkedInAt: checkedIn ? iso(checkedIn) : null,
    checkedOutAt: checkedOut ? iso(checkedOut) : null,
  }
}

/** Uhrzeit wie in den Tests, z. B. „25:30“ für halb zwei am nächsten Tag */
function clock(value: string | null): string {
  if (!value) return '–'
  const minutes = (Date.parse(value) - at('0:00')) / 60_000
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
}

/** Wendet einen Plan an und beschreibt ihn kurz: „check_in 16-18 | 16-18 15:55 –“ (Schicht, Check-in, Schichtende) */
function scanAll(shifts: Attendance[], times: string[]): string[] {
  let list = shifts
  return times.map((time) => {
    const target = scanTarget(list, at(time), 60)
    if (!target) return 'keine Schicht'
    const plan = planScan(list, target, at(time))
    if (!('updates' in plan)) return `${plan.result} ${target.id}`
    list = list.map((a) => ({ ...a, ...plan.updates.find((u) => u.id === a.id) }))
    const changes = plan.updates.map((u) => `${u.id} ${clock(u.checkedInAt)} ${clock(u.checkedOutAt)}`)
    return `${plan.result} ${target.id} | ${changes.join(', ')}`
  })
}
const scan = (shifts: Attendance[], time: string) => scanAll(shifts, [time])[0]

describe('eine Schicht', () => {
  it.each([
    ['zu früh', '14:59', 'keine Schicht'],
    ['eine Stunde vorher', '15:00', 'check_in 16-18 | 16-18 15:00 –'],
    ['pünktlich', '16:00', 'check_in 16-18 | 16-18 16:00 –'],
    ['viel zu spät', '17:44', 'check_in 16-18 | 16-18 17:44 –'],
    // Wer jetzt noch kommt, ist die Ausnahme. Wer geht und nicht eingecheckt war, die Regel.
    ['kurz vor dem Ende', '17:45', 'not_checked_in 16-18'],
    ['nach dem Ende', '22:00', 'not_checked_in 16-18'],
    ['Stunden später', '22:01', 'keine Schicht'],
  ])('nicht eingecheckt, %s', (_name, time, expected) => {
    expect(scan([shift('16-18')], time)).toBe(expected)
  })

  it.each([
    ['mitten in der Schicht', '17:44', 'already 16-18'],
    ['kurz vor dem Ende', '17:45', 'check_out 16-18 | 16-18 15:55 17:45'],
    ['kurz nach dem Ende', '18:15', 'check_out 16-18 | 16-18 15:55 18:15'],
    // Später hat jemand den Scan vergessen. Dann zählt das geplante Ende.
    ['viel später', '18:16', 'check_out 16-18 | 16-18 15:55 18:00'],
  ])('eingecheckt, %s', (_name, time, expected) => {
    expect(scan([shift('16-18', '15:55')], time)).toBe(expected)
  })

  it('ändert bei doppelten Scans nichts', () => {
    expect(scanAll([shift('16-18')], ['15:50', '15:51', '18:01', '18:02', '18:40'])).toEqual([
      'check_in 16-18 | 16-18 15:50 –',
      'already 16-18',
      'check_out 16-18 | 16-18 15:50 18:01',
      'already 16-18',
      'already 16-18',
    ])
    // Wer kurz vor dem Ende kommt, geht nicht mit dem zweiten Scan schon wieder.
    expect(scanAll([shift('16-18')], ['17:44', '17:46', '17:49'])).toEqual([
      'check_in 16-18 | 16-18 17:44 –',
      'already 16-18',
      'check_out 16-18 | 16-18 17:44 17:49',
    ])
  })
})

describe('Schichten direkt hintereinander', () => {
  it('checkt beim Wechsel für die nächste ein und beendet die vorige', () => {
    const list = [shift('18-20'), shift('16-18')]
    expect(scanAll(list, ['15:55', '17:44', '17:50', '17:51', '19:50', '19:51'])).toEqual([
      'check_in 16-18 | 16-18 15:55 –',
      'already 16-18',
      'check_in 18-20 | 16-18 15:55 17:50, 18-20 17:50 –',
      'already 18-20',
      'check_out 18-20 | 18-20 17:50 19:50',
      'already 18-20',
    ])
    expect(scanAll(list, ['15:55', '18:10'])[1]).toBe('check_in 18-20 | 16-18 15:55 18:10, 18-20 18:10 –')
    // Viel später zählt für die vorige das geplante Ende.
    expect(scanAll(list, ['15:55', '18:30'])[1]).toBe('check_in 18-20 | 16-18 15:55 18:00, 18-20 18:30 –')
  })

  it('funktioniert über Mitternacht', () => {
    expect(scanAll([shift('22-24'), shift('24-26')], ['21:55', '24:02', '26:00'])).toEqual([
      'check_in 22-24 | 22-24 21:55 –',
      'check_in 24-26 | 22-24 21:55 24:02, 24-26 24:02 –',
      'check_out 24-26 | 24-26 24:02 26:00',
    ])
  })

  it('trägt mit einem Scan am Ende den ganzen Einsatz ein', () => {
    expect(scanAll([shift('16-18'), shift('18-20'), shift('20-22')], ['15:55', '22:03', '22:04'])).toEqual([
      'check_in 16-18 | 16-18 15:55 –',
      'check_out 20-22 | 18-20 18:00 20:00, 16-18 15:55 18:00, 20-22 20:00 22:03',
      'already 20-22',
    ])
  })

  it('schreibt beim Check-in keine Schicht gut, die niemand bestätigt hat', () => {
    expect(scan([shift('16-18', '15:55'), shift('18-20'), shift('20-22')], '20:05')).toBe(
      'check_in 20-22 | 16-18 15:55 18:00, 20-22 20:05 –',
    )
  })

  it('kommt mit einem Check-in zurecht, der erst nach dem der nächsten Schicht ankommt', () => {
    expect(scan([shift('16-18'), shift('18-20', '17:55')], '15:58')).toBe('check_in 16-18 | 16-18 15:58 17:55')
    expect(scan([shift('16-18'), shift('18-20', '18:20')], '15:58')).toBe('check_in 16-18 | 16-18 15:58 18:00')
  })

  it('meldet, dass jemand laut letztem Eintrag noch da ist, aber nicht bestätigt', () => {
    const second = shift('18-20')
    const third = shift('20-22')
    expect(isContinuing([shift('16-18', '15:55'), second, third], second)).toBe(true)
    expect(isContinuing([shift('16-18', '15:55'), second, third], third)).toBe(true)
    expect(isContinuing([shift('16-18', '15:55', '18:00'), second], second)).toBe(false)
    expect(isContinuing([shift('16-18'), second], second)).toBe(false)
    expect(isContinuing([shift('14-16', '13:55'), second], second)).toBe(false)
    expect(isContinuing([shift('16-18', '15:55'), shift('18-20', '18:00')], shift('18-20', '18:00'))).toBe(false)
  })
})

describe('Schichten mit Pause dazwischen', () => {
  const list = [shift('14-16'), shift('17-19')]

  it('gehören bis 15 Minuten nach dem Ende noch zur ersten', () => {
    expect(scanAll(list, ['14:00', '16:05', '16:06', '16:15', '19:00'])).toEqual([
      'check_in 14-16 | 14-16 14:00 –',
      'check_out 14-16 | 14-16 14:00 16:05',
      'already 14-16',
      'check_in 17-19 | 17-19 16:15 –',
      'check_out 17-19 | 17-19 16:15 19:00',
    ])
  })

  it('lassen ein vergessenes Schichtende stehen, damit es die Bereichsleitung nachträgt', () => {
    expect(scanAll(list, ['14:00', '17:00', '19:00'])).toEqual([
      'check_in 14-16 | 14-16 14:00 –',
      'check_in 17-19 | 17-19 17:00 –',
      'check_out 17-19 | 17-19 17:00 19:00',
    ])
  })
})

describe('von Hand', () => {
  const manual = (type: ScanType, list: Attendance[], target: Attendance, time: string) => {
    const plan = planManual(type, list, target, at(time))
    return 'updates' in plan
      ? plan.updates.map((u) => `${u.id} ${clock(u.checkedInAt)} ${clock(u.checkedOutAt)}`)
      : plan.result
  }

  it('trägt Check-in und vorzeitiges Schichtende ein', () => {
    expect(manual('check_in', [shift('16-18')], shift('16-18'), '16:20')).toEqual(['16-18 16:20 –'])
    const here = shift('16-18', '16:00')
    expect(manual('check_out', [here], here, '16:50')).toEqual(['16-18 16:00 16:50'])
    expect(manual('check_in', [here], here, '16:50')).toBe('already')
    const gone = shift('16-18', '16:00', '16:50')
    expect(manual('check_out', [gone], gone, '17:00')).toBe('already')
  })

  it('trägt eine Schicht ohne Check-in mit den geplanten Zeiten nach', () => {
    const missed = shift('16-18')
    expect(manual('check_out', [missed], missed, '17:50')).toEqual(['16-18 16:00 17:50'])
    expect(manual('check_out', [missed], missed, '30:00')).toEqual(['16-18 16:00 18:00'])
    expect(manual('check_in', [missed], missed, '30:00')).toEqual(['16-18 16:00 –'])
  })

  it('trägt kein Ende vor dem Check-in ein', () => {
    const late = shift('16-18', '18:05')
    expect(manual('check_out', [late], late, '20:00')).toEqual(['16-18 18:05 18:05'])
  })
})
