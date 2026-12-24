// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ApiRequestError, post } from './client'
import type { QueuedScan } from './scan-queue'

const store = vi.hoisted(() => ({ data: new Map<string, unknown>(), broken: false, writing: Promise.resolve() }))
vi.mock('idb-keyval', () => ({
  update: vi.fn(async (key: string, updater: (old: unknown) => unknown) => {
    await store.writing
    if (store.broken) throw new Error('IndexedDB nicht verfügbar')
    store.data.set(key, updater(store.data.get(key)))
  }),
}))
vi.mock('./client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./client')>()),
  post: vi.fn(),
}))

const NOW = Date.parse('2027-08-13T18:00:00Z')
const MINUTE = 60_000

/** Scan mit der Kennung `id`, vor `minutes` Minuten erfasst */
const scan = (id: string, minutes: number, values: Partial<QueuedScan> = {}): QueuedScan => ({
  clientId: id,
  accountId: 'ich',
  areaId: 1,
  qrPayload: `ROA1:${id}`,
  qrHash: `hash-${id}`,
  displayName: null,
  scannedAt: NOW - minutes * MINUTE,
  ...values,
})

/** Neu gestartete App: Das Modul ist frisch geladen, der Speicher auf dem Gerät bleibt. */
async function startApp() {
  vi.resetModules()
  return import('./scan-queue')
}

const stored = () => (store.data.get('roa-scans') ?? []) as QueuedScan[]
const sent = () => vi.mocked(post).mock.calls.map(([, body]) => (body as { clientId: string }).clientId)
/** ApiRequestError aus demselben Modul wie der Prüfling, sonst erkennt ihn `instanceof` nach resetModules nicht. */
async function fail(status: number, code: string, details?: unknown): Promise<ApiRequestError> {
  const client = await import('./client')
  return new client.ApiRequestError(status, code, details)
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  store.data.clear()
  store.broken = false
  store.writing = Promise.resolve()
  vi.mocked(post).mockReset().mockResolvedValue({ action: 'check_in' })
  // Wie im Browser: immer nur einer mit derselben Sperre
  let last: Promise<unknown> = Promise.resolve()
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: (_name: string, run: () => Promise<unknown>) => {
        last = last.then(run)
        return last
      },
    },
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('Warteschlange für Scans (LH-NF-02)', () => {
  it('sendet auch nach einem Neustart der App, den ältesten zuerst und mit dem aktuellen Alter', async () => {
    const before = await startApp()
    await before.queueScan(scan('spaet', 1))
    await before.queueScan(scan('frueh', 5))
    expect(stored()).toHaveLength(2)

    const app = await startApp()
    const { post } = await import('./client')
    vi.mocked(post).mockResolvedValue({ action: 'check_in' })
    vi.setSystemTime(NOW + 10 * MINUTE)
    const answered: string[] = []
    await app.sendScans('ich', (s, a) =>
      answered.push(`${s.clientId} ${'error' in a ? a.error.code : a.result.action}`),
    )
    expect(vi.mocked(post).mock.calls.map(([path, body]) => [path, body])).toEqual([
      ['/lead/scan', { clientId: 'frueh', accountId: 'ich', areaId: 1, qrPayload: 'ROA1:frueh', ageSeconds: 900 }],
      ['/lead/scan', { clientId: 'spaet', accountId: 'ich', areaId: 1, qrPayload: 'ROA1:spaet', ageSeconds: 660 }],
    ])
    expect(answered).toEqual(['frueh check_in', 'spaet check_in'])
    expect(stored()).toEqual([])
  })

  it.each([
    [0, 'network'],
    [401, 'unauthorized'],
    [408, 'unknown'],
    [429, 'rate_limited'],
    [502, 'unknown'],
    [503, 'unknown'],
  ])('hält bei %i an und versucht es später mit derselben Kennung', async (status, code) => {
    const app = await startApp()
    await app.queueScan(scan('a', 2))
    await app.queueScan(scan('b', 1))
    const { post } = await import('./client')
    vi.mocked(post).mockRejectedValueOnce(await fail(status, code))
    const onAnswer = vi.fn()
    await app.sendScans('ich', onAnswer)
    expect(sent()).toEqual(['a'])
    expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ clientId: 'a' }), {
      error: expect.objectContaining({ code }),
    })
    expect(stored().map((s) => s.error)).toEqual([undefined, undefined])

    await app.sendScans('ich', onAnswer)
    expect(sent()).toEqual(['a', 'a', 'b'])
  })

  it.each([400, 403, 404, 409])(
    'behält einen mit %i abgelehnten Scan mit Grund und sendet die übrigen',
    async (status) => {
      const app = await startApp()
      await app.queueScan(scan('a', 2))
      await app.queueScan(scan('b', 1))
      const { post } = await import('./client')
      vi.mocked(post).mockRejectedValueOnce(await fail(status, 'grund', { displayName: 'Testhelfer' }))
      await app.sendScans('ich', () => undefined)
      expect(sent()).toEqual(['a', 'b'])
      expect(stored()).toMatchObject([
        {
          clientId: 'a',
          qrPayload: 'ROA1:a',
          error: { code: 'grund', details: { displayName: 'Testhelfer' }, at: NOW },
        },
      ])

      // Ein abgelehnter Scan geht erst wieder raus, wenn es jemand will.
      await app.sendScans('ich', () => undefined)
      expect(sent()).toEqual(['a', 'b'])
      await app.retryScan('a')
      await app.sendScans('ich', () => undefined)
      expect(sent()).toEqual(['a', 'b', 'a'])
    },
  )

  it('sendet jeden Scan nur einmal, auch bei mehreren Aufrufen gleichzeitig', async () => {
    const app = await startApp()
    await app.queueScan(scan('a', 2))
    const runs = [app.sendScans('ich', () => undefined), app.sendScans('ich', () => undefined)]
    await app.queueScan(scan('b', 1))
    await Promise.all([...runs, app.sendScans('ich', () => undefined)])
    expect(sent()).toEqual(['a', 'b'])
  })

  it('sendet nur Scans des angemeldeten Kontos und löscht beim Abmelden nur dessen Scans', async () => {
    const app = await startApp()
    await app.queueScan(scan('fremd', 2, { accountId: 'andere' }))
    await app.queueScan(scan('eigen', 1))
    await app.sendScans('ich', () => undefined)
    expect(sent()).toEqual(['eigen'])
    await app.queueScan(scan('eigen-2', 1))
    await app.forgetScans('ich')
    expect(stored().map((s) => s.clientId)).toEqual(['fremd'])
  })

  it('verwirft nur abgelehnte Scans, wenn sie gesehen sind', async () => {
    const app = await startApp()
    await app.queueScan(scan('a', 2))
    await app.dismissScan('a')
    expect(stored()).toHaveLength(1)
    const { post } = await import('./client')
    vi.mocked(post).mockRejectedValueOnce(await fail(409, 'grund'))
    await app.sendScans('ich', () => undefined)
    await app.dismissScan('a')
    expect(stored()).toHaveLength(0)
  })

  it('löscht abgelehnte Scans zwei Tage nach der Antwort, wartende drei Tage nach dem Scannen (LH-NF-04)', async () => {
    const DAY = 24 * 60 * MINUTE
    const app = await startApp()
    const { post } = await import('./client')
    await app.queueScan(scan('abgelehnt', 24 * 60))
    vi.mocked(post).mockRejectedValueOnce(await fail(409, 'grund'))
    await app.sendScans('ich', () => undefined)
    // Die Person ist inzwischen abgemeldet, etwa weil sie anderswo ihr Passwort geändert hat.
    await app.queueScan(scan('wartet', 0, { accountId: 'andere' }))
    const left = async (at: number) => {
      vi.setSystemTime(NOW + at)
      await app.loadScans()
      return stored().map((s) => s.clientId)
    }
    expect(await left(2 * DAY - 1)).toEqual(['abgelehnt', 'wartet'])
    expect(await left(2 * DAY)).toEqual(['wartet'])
    expect(await left(3 * DAY - 1)).toEqual(['wartet'])
    expect(await left(3 * DAY)).toEqual([])
  })

  it('sendet bei einem Serverfehler zu einer Person trotzdem die Scans der anderen, ihre eigenen nicht', async () => {
    const app = await startApp()
    await app.queueScan(scan('a', 3))
    await app.queueScan(scan('a-geht', 2, { qrHash: 'hash-a' }))
    await app.queueScan(scan('b', 1))
    const { post } = await import('./client')
    vi.mocked(post).mockRejectedValueOnce(await fail(500, 'internal_error'))
    await app.sendScans('ich', () => undefined)
    expect(sent()).toEqual(['a', 'b'])
    expect(stored().map((s) => s.clientId)).toEqual(['a', 'a-geht'])
    await app.sendScans('ich', () => undefined)
    expect(sent()).toEqual(['a', 'b', 'a', 'a-geht'])
  })

  it('behält ohne Recht für den Bereich keinen QR-Inhalt (LH-NF-04)', async () => {
    const app = await startApp()
    await app.queueScan(scan('a', 1))
    const { post } = await import('./client')
    vi.mocked(post).mockRejectedValueOnce(await fail(403, 'forbidden'))
    await app.sendScans('ich', () => undefined)
    expect(stored()).toMatchObject([{ clientId: 'a', qrPayload: '', error: { code: 'forbidden' } }])
  })

  it('sendet nur den gewünschten Scan noch einmal', async () => {
    const app = await startApp()
    await app.queueScan(scan('a', 2))
    await app.queueScan(scan('b', 1))
    const { post } = await import('./client')
    vi.mocked(post).mockRejectedValue(await fail(409, 'grund'))
    await app.sendScans('ich', () => undefined)
    await app.retryScan('a')
    expect(stored().map((s) => [s.clientId, s.error?.code])).toEqual([
      ['a', undefined],
      ['b', 'grund'],
    ])
  })

  it('gibt nach 8 Sekunden ohne Antwort auf und nennt kein Alter unter null', async () => {
    const app = await startApp()
    // Die Uhr des Geräts wurde inzwischen zurückgestellt.
    await app.queueScan(scan('a', -5))
    const { post } = await import('./client')
    vi.useFakeTimers({ now: NOW })
    vi.mocked(post).mockImplementation(
      (_path, _body, signal) =>
        new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(new Error('abgebrochen')))),
    )
    const onAnswer = vi.fn()
    const run = app.sendScans('ich', onAnswer)
    await vi.advanceTimersByTimeAsync(7_999)
    expect(vi.mocked(post).mock.calls[0]?.[1]).toMatchObject({ ageSeconds: 0 })
    expect(onAnswer).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await run
    expect(onAnswer.mock.calls[0]?.[1]).toMatchObject({ error: { code: 'network' } })
    expect(stored()).toHaveLength(1)
  })

  it('fragt nach einer unvollständigen Antwort noch einmal', async () => {
    const app = await startApp()
    await app.queueScan(scan('a', 1))
    const { post } = await import('./client')
    vi.mocked(post).mockResolvedValueOnce(null)
    await app.sendScans('ich', () => undefined)
    expect(stored()).toHaveLength(1)
    await app.sendScans('ich', () => undefined)
    expect(sent()).toEqual(['a', 'a'])
    expect(stored()).toEqual([])
  })

  it('zeigt einen Scan sofort und merkt sich die Antwort zu jedem', async () => {
    const app = await startApp()
    const { result } = renderHook(app.useScanState)
    let written = () => {}
    store.writing = new Promise((resolve) => {
      written = resolve
    })
    act(() => void app.queueScan(scan('a', 2)))
    expect(result.current.scans.map((s) => s.clientId)).toEqual(['a'])
    expect(stored()).toEqual([])
    written()
    await act(() => app.queueScan(scan('b', 1)))
    // Zweimal dieselbe Kennung ist derselbe Scan.
    await act(() => app.queueScan(scan('b', 1)))
    expect(stored()).toHaveLength(2)
    const { post } = await import('./client')
    vi.mocked(post).mockImplementation(async (_path, body) => ({ action: (body as { clientId: string }).clientId }))
    await act(() => app.sendScans('ich', () => undefined))
    expect(result.current).toEqual({ scans: [], answers: { a: { action: 'a' }, b: { action: 'b' } } })
    await act(() => app.forgetScans('ich'))
    expect(result.current.answers).toEqual({})
  })

  it('funktioniert ohne IndexedDB, solange die App offen ist', async () => {
    store.broken = true
    const app = await startApp()
    await app.queueScan(scan('a', 2))
    await app.queueScan(scan('b', 1))
    await app.sendScans('ich', () => undefined)
    expect(sent()).toEqual(['a', 'b'])
  })

  it('verliert keinen Scan, wenn das Speichern zwischendurch scheitert', async () => {
    const app = await startApp()
    await app.queueScan(scan('a', 3))
    store.broken = true
    await app.queueScan(scan('b', 2))
    store.broken = false
    await app.queueScan(scan('c', 1))
    expect(stored().map((s) => s.clientId)).toEqual(['a', 'b', 'c'])

    // Ebenso beim Entfernen: Ein gesendeter Scan kommt nicht zurück.
    const { post } = await import('./client')
    vi.mocked(post).mockImplementation(async (_path, body) => {
      store.broken = (body as { clientId: string }).clientId === 'a'
      return { action: 'check_in' }
    })
    await app.sendScans('ich', () => undefined)
    expect(sent()).toEqual(['a', 'b', 'c'])
    expect(stored()).toEqual([])
  })
})
