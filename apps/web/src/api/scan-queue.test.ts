// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ApiRequestError, post } from './client'
import type { QueuedScan } from './scan-queue'

const store = vi.hoisted(() => ({ data: new Map<string, unknown>(), broken: false }))
vi.mock('idb-keyval', () => ({
  update: vi.fn(async (key: string, updater: (old: unknown) => unknown) => {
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
afterEach(() => vi.useRealTimers())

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
    await app.sendScans('ich', (s, error) => answered.push(`${s.clientId} ${error?.code ?? 'ok'}`))
    expect(vi.mocked(post).mock.calls.map(([path, body]) => [path, body])).toEqual([
      ['/lead/scan', { clientId: 'frueh', accountId: 'ich', areaId: 1, qrPayload: 'ROA1:frueh', ageSeconds: 900 }],
      ['/lead/scan', { clientId: 'spaet', accountId: 'ich', areaId: 1, qrPayload: 'ROA1:spaet', ageSeconds: 660 }],
    ])
    expect(answered).toEqual(['frueh ok', 'spaet ok'])
    expect(stored()).toEqual([])
  })

  it.each([
    [0, 'network'],
    [401, 'unauthorized'],
    [408, 'unknown'],
    [429, 'rate_limited'],
    [500, 'internal_error'],
    [502, 'unknown'],
  ])('hält bei %i an und versucht es später mit derselben Kennung', async (status, code) => {
    const app = await startApp()
    await app.queueScan(scan('a', 2))
    await app.queueScan(scan('b', 1))
    const { post } = await import('./client')
    vi.mocked(post).mockRejectedValueOnce(await fail(status, code))
    const onAnswer = vi.fn()
    await app.sendScans('ich', onAnswer)
    expect(sent()).toEqual(['a'])
    expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ clientId: 'a' }), expect.objectContaining({ code }))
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
        { clientId: 'a', error: { code: 'grund', details: { displayName: 'Testhelfer' } } },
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

  it('löscht Scans nach zwei Tagen', async () => {
    const app = await startApp()
    await app.queueScan(scan('a', 0))
    vi.setSystemTime(NOW + 48 * 60 * MINUTE - 1)
    await app.loadScans()
    expect(stored()).toHaveLength(1)
    vi.setSystemTime(NOW + 48 * 60 * MINUTE)
    await app.loadScans()
    expect(stored()).toHaveLength(0)
  })

  it('funktioniert ohne IndexedDB, solange die App offen ist', async () => {
    store.broken = true
    const app = await startApp()
    await app.queueScan(scan('a', 2))
    await app.queueScan(scan('b', 1))
    await app.sendScans('ich', () => undefined)
    expect(sent()).toEqual(['a', 'b'])
  })
})
