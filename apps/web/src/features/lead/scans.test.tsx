// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError, get } from '../../api/client'
import { qk } from '../../api/queries'
import { type QueuedScan, type ScanAnswer, sendScans, useScanState } from '../../api/scan-queue'
import type { LeadArea, ScanResult } from '../../api/types'
import { storeQrReader } from '../../lib/qr-reader'
import { usePreparedScanner, useSendScans } from './scans'

vi.mock('../../api/scan-queue', () => ({
  loadScans: vi.fn(),
  sendScans: vi.fn(async () => undefined),
  useScanState: vi.fn(),
  forgetScans: vi.fn(),
}))
vi.mock('../../lib/qr-reader', () => ({ storeQrReader: vi.fn(async () => undefined) }))
vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  get: vi.fn(),
}))

const scan = (accountId: string, values: Partial<QueuedScan> = {}) =>
  ({ clientId: 'c', accountId, areaId: 7, ...values }) as QueuedScan
let scans: QueuedScan[] = []
let visibility = 'visible'

beforeEach(() => {
  vi.useFakeTimers()
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility as DocumentVisibilityState)
  vi.mocked(sendScans).mockClear()
  vi.mocked(storeQrReader).mockClear()
  vi.mocked(get)
    .mockReset()
    .mockImplementation(async () => ({ areas: [] }))
  vi.mocked(useScanState).mockImplementation(() => ({ scans, answers: {} }))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function start(hook: () => void, me: object | null) {
  const qc = new QueryClient()
  qc.setQueryData(qk.me, me)
  const invalidate = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
  return { ...renderHook(hook, { wrapper }), qc, invalidate }
}

const RESULT = {
  result: { action: 'check_in', assignment: { id: '1', checkedInAt: 'jetzt', checkedOutAt: null } } as ScanResult,
}
/** Meldet eine Antwort des Servers zum ersten Scan. */
const onAnswer = (answer: ScanAnswer) =>
  act(() => vi.mocked(sendScans).mock.lastCall?.[1](scans[0] as QueuedScan, answer))

describe('useSendScans', () => {
  it('sendet sofort, alle 15 Sekunden und sobald wieder Netz da ist', () => {
    scans = [scan('ich')]
    const { unmount } = start(useSendScans, { id: 'ich' })
    expect(sendScans).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(30_000)
    expect(sendScans).toHaveBeenCalledTimes(3)
    window.dispatchEvent(new Event('online'))
    expect(sendScans).toHaveBeenCalledTimes(4)
    unmount()
    vi.advanceTimersByTime(30_000)
    expect(sendScans).toHaveBeenCalledTimes(4)
  })

  it('sendet nicht im Hintergrund, aber gleich beim Zurückkehren', () => {
    scans = [scan('ich')]
    visibility = 'hidden'
    start(useSendScans, { id: 'ich' })
    vi.advanceTimersByTime(30_000)
    expect(sendScans).not.toHaveBeenCalled()
    visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    expect(sendScans).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['ohne Scans', [], { id: 'ich' }],
    ['für Scans eines anderen Kontos', [scan('andere')], { id: 'ich' }],
    ['für schon abgelehnte Scans', [scan('ich', { error: { code: 'qr_unknown', at: 1 } })], { id: 'ich' }],
    ['ohne Anmeldung', [scan('ich')], null],
  ])('sendet nichts %s', (_name, list, me) => {
    scans = list
    start(useSendScans, me)
    vi.advanceTimersByTime(30_000)
    expect(sendScans).not.toHaveBeenCalled()
  })

  it.each([
    ['einer Antwort', RESULT, qk.leadArea(7)],
    ['einer Ablehnung', { error: new ApiRequestError(409, 'not_checked_in') }, qk.leadArea(7)],
    ['einer abgelaufenen Sitzung', { error: new ApiRequestError(401, 'unauthorized') }, qk.me],
    ['einem entzogenen Bereich', { error: new ApiRequestError(403, 'forbidden') }, qk.me],
    ['einem Versuch ohne Verbindung', { error: new ApiRequestError(0, 'network') }, null],
  ] satisfies [string, ScanAnswer, unknown][])('lädt nach %s das Richtige neu', async (_name, answer, key) => {
    scans = [scan('ich')]
    const { invalidate } = start(useSendScans, { id: 'ich' })
    onAnswer(answer)
    expect(invalidate.mock.calls.map(([filter]) => filter?.queryKey)).toEqual(key ? [key] : [])
  })

  it('trägt die bestätigten Zeiten gleich ein, ohne den übrigen Stand als neu auszugeben', () => {
    scans = [scan('ich')]
    const { qc } = start(useSendScans, { id: 'ich' })
    onAnswer(RESULT)
    // Ist der Bereich noch gar nicht geladen, gibt es nichts zu ändern.
    expect(qc.getQueryData(qk.leadArea(7))).toBeUndefined()

    const person = (id: string) => ({ id, checkedInAt: null, checkedOutAt: null })
    const area = (assignments: object[]) => ({ now: 'alt', shifts: [{ id: 1, assignments }] }) as unknown as LeadArea
    qc.setQueryData(qk.leadArea(7), area([person('1'), person('2')]), { updatedAt: 1_000 })
    onAnswer(RESULT)
    expect(qc.getQueryData(qk.leadArea(7))).toEqual(
      area([{ id: '1', checkedInAt: 'jetzt', checkedOutAt: null }, person('2')]),
    )
    expect(qc.getQueryState(qk.leadArea(7))?.dataUpdatedAt).toBe(1_000)
  })
})

describe('usePreparedScanner', () => {
  const loaded = () => vi.mocked(get).mock.calls.map(([path]) => path)

  it.each([
    ['einer Bereichsleitung', { id: '1', isOrga: false, leadAreaIds: [7, 9] }, 1, ['areas', '7', '9']],
    ['der Orga', { id: '1', isOrga: true, leadAreaIds: [] }, 1, ['areas']],
    ['einem Helfer', { id: '1', isOrga: false, leadAreaIds: [] }, 0, []],
    ['einem Besucher', null, 0, []],
  ])('lädt bei %s, was zum Scannen ohne Verbindung nötig ist', (_name, me, times, paths) => {
    start(usePreparedScanner, me)
    expect(storeQrReader).toHaveBeenCalledTimes(times)
    expect(loaded().map((path) => path.split('/').at(-1))).toEqual(paths)
  })

  it('versucht es auch ohne das Ereignis „online“ weiter, bis alles auf dem Gerät ist', async () => {
    vi.mocked(storeQrReader).mockRejectedValueOnce(new Error('offline'))
    let online = false
    vi.mocked(get).mockImplementation(async () => {
      if (!online) throw new ApiRequestError(0, 'network')
      return { areas: [] }
    })
    const { unmount } = start(usePreparedScanner, { id: '1', isOrga: false, leadAreaIds: [7] })
    await act(() => vi.advanceTimersByTimeAsync(59_000))
    online = true
    vi.mocked(get).mockClear()
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(storeQrReader).toHaveBeenCalledTimes(2)
    expect(loaded()).toEqual(['/festival/areas', '/lead/areas/7'])
    // Was da ist, lädt frühestens nach fünf Minuten neu.
    await act(() => vi.advanceTimersByTimeAsync(4 * 60_000))
    expect(loaded()).toHaveLength(2)
    unmount()
    vi.mocked(storeQrReader).mockClear()
    await act(() => vi.advanceTimersByTimeAsync(10 * 60_000))
    expect(storeQrReader).not.toHaveBeenCalled()
  })

  it('versucht es noch einmal, sobald wieder Verbindung da ist, lädt aber nichts doppelt', async () => {
    vi.mocked(storeQrReader).mockRejectedValueOnce(new Error('offline'))
    const { unmount } = start(usePreparedScanner, { id: '1', isOrga: false, leadAreaIds: [7] })
    await act(() => vi.advanceTimersByTimeAsync(0))
    window.dispatchEvent(new Event('online'))
    expect(storeQrReader).toHaveBeenCalledTimes(2)
    expect(loaded()).toEqual(['/festival/areas', '/lead/areas/7'])
    unmount()
    window.dispatchEvent(new Event('online'))
    expect(storeQrReader).toHaveBeenCalledTimes(2)
  })
})
