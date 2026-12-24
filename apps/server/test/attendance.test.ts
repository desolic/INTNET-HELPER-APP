import type { ScanType } from '@roa/shared'
import { describe, expect, it } from 'vitest'
import {
  type Attendance,
  checkInOpensAt,
  continuingFrom,
  planManual,
  planScan,
  scanTarget,
} from '../src/modules/lead/attendance.js'

/** Zeitpunkt am Festivalfreitag. Stunden ab 24 liegen am nächsten Tag. */
const at = (time: string) => {
  const [h = 0, m = 0] = time.split(':').map(Number)
  return Date.UTC(2027, 7, 13, h, m)
}
const iso = (time: string) => new Date(at(time)).toISOString()
const isoOf = (ms: number) => new Date(ms).toISOString()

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
  return run(shifts, times).answers
}

function run(shifts: Attendance[], times: string[]) {
  let list = shifts
  const answers = times.map((time) => {
    const target = scanTarget(list, at(time), 60)
    if (!target) return 'keine Schicht'
    const plan = planScan(list, target, at(time))
    if (!('updates' in plan)) return `${plan.result} ${target.id}`
    list = list.map((a) => ({ ...a, ...plan.updates.find((u) => u.id === a.id) }))
    const changes = plan.updates.map((u) => `${u.id} ${clock(u.checkedInAt)} ${clock(u.checkedOutAt)}`)
    return `${plan.result} ${target.id} | ${changes.join(', ')}`
  })
  const state = list.toSorted((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
  return { answers, state: state.map((a) => `${a.id} ${clock(a.checkedInAt)} ${clock(a.checkedOutAt)}`) }
}

/** Alle Reihenfolgen */
function permutations<T>(items: T[]): T[][] {
  if (items.length < 2) return [items]
  return items.flatMap((item, i) => permutations(items.toSpliced(i, 1)).map((rest) => [item, ...rest]))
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
    // Viel später ist die Person geblieben, ohne dass jemand gescannt hat: Beide Schichten zählen ohne Lücke.
    expect(scanAll(list, ['15:55', '18:16'])[1]).toBe('check_in 18-20 | 16-18 15:55 18:00, 18-20 18:00 –')
    expect(scanAll(list, ['15:55', '19:30'])[1]).toBe('check_in 18-20 | 16-18 15:55 18:00, 18-20 18:00 –')
    // Wer für die vorige nicht da war, kommt wirklich erst jetzt.
    expect(scan(list, '18:30')).toBe('check_in 18-20 | 18-20 18:30 –')
    expect(scan([shift('16-18', '15:55', '18:00'), shift('18-20')], '18:30')).toBe('check_in 18-20 | 18-20 18:30 –')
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

  it('schreibt am Ende nur die Schichten seit dem letzten Check-in gut', () => {
    expect(scan([shift('16-18'), shift('18-20', '18:00'), shift('20-22')], '22:00')).toBe(
      'check_out 20-22 | 18-20 18:00 20:00, 20-22 20:00 22:00',
    )
    // Nach dem Schichtende ist die Person gegangen, ein Scan am Ende der nächsten belegt nichts.
    expect(scan([shift('16-18', '15:55', '18:00'), shift('18-20')], '20:00')).toBe('not_checked_in 18-20')
  })

  it('braucht die Schichten nicht in zeitlicher Reihenfolge', () => {
    for (const list of permutations([shift('16-18'), shift('18-20'), shift('20-22')])) {
      expect(scanAll(list, ['15:55', '22:03'])[1]).toBe(
        'check_out 20-22 | 18-20 18:00 20:00, 16-18 15:55 18:00, 20-22 20:00 22:03',
      )
    }
    for (const list of permutations([shift('16-18'), shift('18-20', '17:55'), shift('20-22')])) {
      expect(scan(list, '15:58')).toBe('check_in 16-18 | 16-18 15:58 17:55')
    }
  })

  describe('Scans von mehreren Handys, die in anderer Reihenfolge ankommen', () => {
    it('beendet eine Schicht spätestens mit dem Check-in für eine danach', () => {
      expect(scan([shift('16-18'), shift('18-20', '17:55')], '15:58')).toBe('check_in 16-18 | 16-18 15:58 17:55')
      // Der andere Eintrag kam viel später als beim Wechsel üblich. Dann ist die Person durchgehend geblieben.
      expect(scan([shift('16-18'), shift('18-20', '18:20')], '15:58')).toBe(
        'check_in 16-18 | 18-20 18:00 –, 16-18 15:58 18:00',
      )
      // Auch wenn die Schicht dazwischen ausgelassen wurde.
      expect(scan([shift('16-18'), shift('18-20'), shift('20-22', '20:00')], '15:58')).toBe(
        'check_in 16-18 | 16-18 15:58 18:00',
      )
      expect(scan([shift('16-18', '16:00'), shift('18-20', '17:48')], '18:10')).toBe('already 18-20')
      expect(scan([shift('14-16'), shift('17-19', '17:00')], '14:00')).toBe('check_in 14-16 | 14-16 14:00 –')
    })

    it('lässt zwischen Schichten keine Lücke, wenn der erste Scan zuletzt ankommt', () => {
      const shifts = [shift('16-18'), shift('18-20')]
      for (const times of permutations(['15:55', '19:30']))
        expect(run(shifts, times).state).toEqual(['16-18 15:55 18:00', '18-20 18:00 –'])
      // Bis 15 Minuten nach dem Ende ist es der übliche Wechsel, die Zeit des Scans gilt.
      expect(scan([shift('16-18'), shift('18-20', '18:15')], '16:00')).toBe('check_in 16-18 | 16-18 16:00 18:15')
      // Mit kurzer Pause zählt die zweite ab ihrem Beginn, ein eingetragenes Ende bleibt.
      expect(scan([shift('16-18'), shift('18:10-20', '18:40', '19:00')], '16:00')).toBe(
        'check_in 16-18 | 18:10-20 18:10 19:00, 16-18 16:00 18:10',
      )
      // Wer vorher ausgetragen war, kam wirklich später wieder.
      expect(scan([shift('16-18', '16:30', '17:00'), shift('18-20', '19:30')], '16:00')).toBe(
        'check_in 16-18 | 16-18 16:00 17:00',
      )
      // Eine Schicht, die niemand bestätigt hat, bleibt auch hier offen.
      expect(scan([shift('16-18'), shift('18-20'), shift('20-22', '21:00')], '16:00')).toBe(
        'check_in 16-18 | 16-18 16:00 18:00',
      )
    })

    it('nimmt den früheren von zwei Check-ins', () => {
      expect(scan([shift('16-18', '17:30')], '15:55')).toBe('check_in 16-18 | 16-18 15:55 –')
      // Ein schon eingetragenes Schichtende bleibt.
      expect(scan([shift('16-18', '17:30', '18:01')], '15:55')).toBe('check_in 16-18 | 16-18 15:55 18:01')
      expect(scan([shift('16-18', '17:00', '17:20'), shift('18-20', '17:55')], '15:55')).toBe(
        'check_in 16-18 | 16-18 15:55 17:20',
      )
      // Die Schicht davor endet dann auch früher.
      expect(scan([shift('16-18', '15:55', '18:05'), shift('18-20', '18:05')], '17:50')).toBe(
        'check_in 18-20 | 16-18 15:55 17:50, 18-20 17:50 –',
      )
    })

    it('ergibt immer denselben Stand', () => {
      const times = ['15:55', '16:20', '17:50', '18:30', '19:55']
      const shifts = [shift('16-18'), shift('18-20'), shift('20-22')]
      const states = permutations(times).map((order) => run(shifts, order).state.join(', '))
      expect(new Set(states)).toEqual(new Set(['16-18 15:55 17:50, 18-20 17:50 19:55, 20-22 19:55 –']))
    })
  })

  it('nennt die Schicht, aus der jemand laut letztem Eintrag noch da ist', () => {
    const second = shift('18-20')
    const third = shift('20-22')
    const from = (list: Attendance[], target: Attendance) => continuingFrom(list, target)?.id
    expect(from([shift('16-18', '15:55'), second, third], second)).toBe('16-18')
    expect(from([shift('16-18', '15:55'), second, third], third)).toBe('16-18')
    expect(from([shift('16-18', '15:55', '18:00'), second], second)).toBeUndefined()
    expect(from([shift('16-18'), second], second)).toBeUndefined()
    expect(from([shift('14-16', '13:55'), second], second)).toBeUndefined()
    expect(from([shift('16-18', '15:55'), shift('18-20', '18:00')], shift('18-20', '18:00'))).toBeUndefined()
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

  it('beendet beim Wechsel die Schicht davor', () => {
    const next = shift('18-20')
    expect(manual('check_in', [shift('16-18', '15:55'), next], next, '17:50')).toEqual([
      '16-18 15:55 17:50',
      '18-20 17:50 –',
    ])
    expect(manual('check_out', [shift('16-18', '15:55'), next], next, '20:05')).toEqual([
      '16-18 15:55 18:00',
      '18-20 18:00 20:05',
    ])
    // Schon für die nächste eingecheckt: Dieselbe Zeit zählt nicht doppelt.
    const first = shift('16-18', '15:55')
    expect(manual('check_out', [first, shift('18-20', '17:48')], first, '18:10')).toEqual(['16-18 15:55 17:48'])
    // Die Person ist länger geblieben, dann beginnt die nächste erst danach.
    expect(manual('check_out', [shift('16-18', '15:55', '18:05'), next], next, '20:00')).toEqual(['18-20 18:05 20:00'])
  })

  it('bestätigt mit „War da“ keine ausgelassene Schicht dazwischen', () => {
    const last = shift('20-22')
    expect(manual('check_out', [shift('16-18', '15:55'), shift('18-20'), last], last, '23:00')).toEqual([
      '16-18 15:55 18:00',
      '20-22 20:00 22:00',
    ])
  })

  it('beendet die laufende Schicht nicht sofort wieder, wenn danach der QR-Code kommt', () => {
    expect(scan([shift('16-18'), shift('18-20', '17:10')], '17:20')).toBe('check_in 16-18 | 16-18 17:20 –')
  })

  it('geht für die nächste Schicht erst ab dem Wechsel, sonst ab dem Vorlauf', () => {
    const opens = (list: Attendance[], target: Attendance) => clock(isoOf(checkInOpensAt(list, target, 60)))
    const next = shift('18-20')
    expect(opens([next], next)).toBe('17:00')
    expect(opens([shift('16-18', '15:55'), next], next)).toBe('17:45')
    expect(opens([shift('16-18'), next], next)).toBe('17:45')
    // Aus der Schicht davor schon ausgetragen
    expect(opens([shift('16-18', '15:55', '16:30'), next], next)).toBe('17:00')
    // Mit Pause dazwischen, so lange ein Scan noch die Schicht davor meint
    expect(opens([shift('15-17'), next], next)).toBe('17:15')
  })
})
