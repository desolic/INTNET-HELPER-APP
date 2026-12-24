import { hydrate, QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CACHE_BUSTER, dropExpiredLeadAreas, writeOfflineCache } from './offline-cache'
import { OFFLINE_CACHE_KEY, qk } from './queries'

const store = vi.hoisted(() => new Map<string, unknown>())
vi.mock('idb-keyval', () => ({
  del: vi.fn(),
  update: vi.fn(async (key: string, updater: (old: unknown) => unknown) => {
    store.set(key, updater(store.get(key)))
  }),
}))

const ME = { id: '1', displayName: 'Testhelfer 1' }
const OTHER = { id: '2', displayName: 'Testhelfer 2' }

/** Stand eines Tabs: je Abfrage Daten und Zeitpunkt, zu dem sie geladen wurden */
function tab(entries: [readonly (string | number)[], unknown, number][]) {
  const qc = new QueryClient()
  for (const [key, data, updatedAt] of entries) qc.setQueryData(key, data, { updatedAt })
  return qc
}

/** Was eine neu gestartete App aus dem Speicher bekommt */
function restored() {
  const qc = new QueryClient()
  hydrate(qc, JSON.parse(store.get(OFFLINE_CACHE_KEY) as string).clientState)
  return qc
}

beforeEach(() => store.clear())

describe('writeOfflineCache', () => {
  it('behält Abfragen, die nur ein anderer Tab desselben Kontos geladen hat, und je Abfrage den neueren Stand', async () => {
    await writeOfflineCache(
      tab([
        [qk.me, ME, 1],
        [qk.qr, 'code', 1],
        [qk.myShifts, ['neu'], 5],
        [qk.shifts, ['alt'], 1],
      ]),
    )
    await writeOfflineCache(
      tab([
        [qk.me, { ...ME, displayName: 'Neuer Name' }, 2],
        [qk.myShifts, ['alt'], 3],
        [qk.shifts, ['neu'], 4],
      ]),
    )

    const qc = restored()
    expect(qc.getQueryData(qk.me)).toEqual({ ...ME, displayName: 'Neuer Name' })
    expect(qc.getQueryData(qk.qr)).toBe('code')
    expect(qc.getQueryData(qk.myShifts)).toEqual(['neu'])
    expect(qc.getQueryData(qk.shifts)).toEqual(['neu'])
  })

  it('schreibt nichts, solange das Konto nicht bekannt ist', async () => {
    await writeOfflineCache(
      tab([
        [qk.me, ME, 1],
        [qk.qr, 'code', 1],
      ]),
    )
    const before = store.get(OFFLINE_CACHE_KEY)
    await writeOfflineCache(tab([[qk.festival, { id: 1 }, 2]]))
    expect(store.get(OFFLINE_CACHE_KEY)).toBe(before)
  })

  it.each([
    ['einem anderen Konto', OTHER],
    ['niemandem (abgemeldet)', null],
  ])('übernimmt nichts aus dem Speicher, wenn der Tab %s gehört', async (_name, me) => {
    await writeOfflineCache(
      tab([
        [qk.me, ME, 9],
        [qk.qr, 'code-des-ersten-kontos', 9],
      ]),
    )
    await writeOfflineCache(tab([[qk.me, me, 1]]))
    expect(restored().getQueryData(qk.me)).toEqual(me)
    expect(store.get(OFFLINE_CACHE_KEY)).not.toContain('code-des-ersten-kontos')
  })

  it.each([
    ['nach einer Abmeldung', (own: string) => own.replace(JSON.stringify(ME), 'null')],
    ['mit einer anderen Fassung', (own: string) => own.replace(`"buster":"${CACHE_BUSTER}"`, '"buster":"alt"')],
    ['mit unlesbarem Inhalt', () => '{'],
    ['ohne Abfragen', () => '{}'],
    ['ohne Konto', (own: string) => own.replaceAll('[\\"me\\"]', '[\\"anders\\"]')],
    ['mit einem fremden Wert', () => 7],
  ])('ersetzt einen Speicher %s', async (_name, change) => {
    await writeOfflineCache(
      tab([
        [qk.me, ME, 9],
        [qk.qr, 'alter-code', 9],
      ]),
    )
    const stored = change(store.get(OFFLINE_CACHE_KEY) as string)
    expect(stored).not.toBe(store.get(OFFLINE_CACHE_KEY))
    store.set(OFFLINE_CACHE_KEY, stored)

    await writeOfflineCache(tab([[qk.me, ME, 1]]))

    const qc = restored()
    expect(qc.getQueryData(qk.me)).toEqual(ME)
    expect(qc.getQueryData(qk.qr)).toBeUndefined()
  })

  it('behält öffentliche Daten eines anderen Tabs auch, wenn niemand angemeldet ist', async () => {
    await writeOfflineCache(
      tab([
        [qk.me, null, 1],
        [qk.festival, { id: 1 }, 1],
      ]),
    )
    await writeOfflineCache(tab([[qk.me, null, 2]]))
    expect(restored().getQueryData(qk.festival)).toEqual({ id: 1 })
  })

  it('übernimmt ohne Anmeldung nichts aus einem Speicher, der sein Konto nicht nennt', async () => {
    await writeOfflineCache(
      tab([
        [qk.me, null, 1],
        [qk.qr, 'code-ohne-konto', 1],
      ]),
    )
    store.set(OFFLINE_CACHE_KEY, (store.get(OFFLINE_CACHE_KEY) as string).replaceAll('[\\"me\\"]', '[\\"anders\\"]'))
    await writeOfflineCache(tab([[qk.me, null, 2]]))
    expect(store.get(OFFLINE_CACHE_KEY)).not.toContain('code-ohne-konto')
  })

  it('lässt einen Stand aus der Zeit einer vorgestellten Uhr nicht über neuere Daten gewinnen', async () => {
    const hour = 60 * 60_000
    const now = Date.now()
    await writeOfflineCache(
      tab([
        [qk.me, ME, now + 6 * hour],
        [qk.qr, 'alter-code', now + 6 * hour],
        [qk.shifts, ['nur hier'], now + 6 * hour],
      ]),
    )
    await writeOfflineCache(
      tab([
        [qk.me, ME, now],
        [qk.qr, 'neuer-code', now],
      ]),
    )
    expect(restored().getQueryData(qk.qr)).toBe('neuer-code')
    expect(restored().getQueryData(qk.shifts)).toEqual(['nur hier'])
  })

  it('behält Daten, deren letztes Nachladen gescheitert ist, und lässt Abfragen ohne Daten weg', async () => {
    const qc = tab([[qk.me, ME, 1]])
    const fail = (queryKey: readonly string[]) =>
      qc.fetchQuery({ queryKey, queryFn: () => Promise.reject(new Error('kein Empfang')) }).catch(() => undefined)
    await Promise.all([fail(qk.me), fail(qk.qr)])

    await writeOfflineCache(qc)

    expect(qc.getQueryState(qk.me)?.status).toBe('error')
    const keys = JSON.parse(store.get(OFFLINE_CACHE_KEY) as string).clientState.queries.map(
      (query: { queryKey: string[] }) => query.queryKey,
    )
    expect(keys).toEqual([['me']])
  })

  describe('Ansicht der Bereichsleitung (LH-NF-04)', () => {
    const LEAD = { ...ME, isOrga: false, leadAreaIds: [7] }
    const area = (name: string) => ({
      area: { id: 7, name },
      shifts: [{ id: 1, assignments: [{ displayName: 'Testhelfer', phone: '+49 000 1', experience: 'geheim' }] }],
    })
    const hours = (n: number) => Date.now() - n * 60 * 60_000

    it('bleibt mit Telefonnummern, aber ohne Angaben zur Erfahrung', async () => {
      const qc = tab([
        [qk.me, LEAD, hours(1)],
        [qk.leadArea(7), area('Bar'), hours(1)],
      ])
      await writeOfflineCache(qc)
      expect(restored().getQueryData(qk.leadArea(7))).toMatchObject({
        shifts: [{ assignments: [{ phone: '+49 000 1', experience: null }] }],
      })
      // Die geöffnete Seite zeigt sie weiter.
      expect(qc.getQueryData(qk.leadArea(7))).toEqual(area('Bar'))
    })

    it('verschwindet nach zwei Tagen, aus der App wie aus dem Speicher', async () => {
      await writeOfflineCache(
        tab([
          [qk.me, LEAD, hours(47)],
          [qk.leadArea(7), area('Bar'), hours(47)],
        ]),
      )
      expect(store.get(OFFLINE_CACHE_KEY)).toContain('Testhelfer')
      vi.useFakeTimers({ now: Date.now() + 2 * 60 * 60_000, toFake: ['Date'] })
      await writeOfflineCache(tab([[qk.me, LEAD, hours(0)]]))
      expect(store.get(OFFLINE_CACHE_KEY)).not.toContain('+49 000 1')
      await writeOfflineCache(
        tab([
          [qk.me, LEAD, hours(0)],
          [qk.leadArea(7), area('Bar'), hours(49)],
        ]),
      )
      expect(store.get(OFFLINE_CACHE_KEY)).not.toContain('+49 000 1')
      vi.useRealTimers()
    })

    it('verschwindet nach dem Start der App, wenn sie zu alt ist, alles andere bleibt', () => {
      const qc = tab([
        [qk.me, LEAD, hours(49)],
        [qk.leadArea(7), area('Bar'), hours(49)],
        [qk.leadArea(8), area('Küche'), hours(47)],
      ])
      dropExpiredLeadAreas(qc)
      expect(qc.getQueryData(qk.leadArea(7))).toBeUndefined()
      expect(qc.getQueryData(qk.leadArea(8))).toEqual(area('Küche'))
      expect(qc.getQueryData(qk.me)).toEqual(LEAD)
    })

    it('verschwindet, wenn die Person den Bereich nicht mehr leitet', async () => {
      await writeOfflineCache(
        tab([
          [qk.me, LEAD, 1],
          [qk.leadArea(7), area('Bar'), hours(1)],
        ]),
      )
      await writeOfflineCache(tab([[qk.me, { ...LEAD, leadAreaIds: [8] }, 2]]))
      expect(store.get(OFFLINE_CACHE_KEY)).not.toContain('+49 000 1')
    })
  })
})
