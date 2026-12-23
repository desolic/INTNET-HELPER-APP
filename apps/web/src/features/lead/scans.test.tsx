// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '../../api/client'
import { qk } from '../../api/queries'
import { type QueuedScan, sendScans, useScanState } from '../../api/scan-queue'
import { storeQrReader } from '../../lib/qr-reader'
import { useSendScans, useStoredQrReader } from './scans'

vi.mock('../../api/scan-queue', () => ({
  loadScans: vi.fn(),
  sendScans: vi.fn(async () => undefined),
  useScanState: vi.fn(),
  forgetScans: vi.fn(),
}))
vi.mock('../../lib/qr-reader', () => ({ storeQrReader: vi.fn(async () => undefined) }))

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
  vi.mocked(useScanState).mockImplementation(() => ({ scans, answer: null }))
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
  return { ...renderHook(hook, { wrapper }), invalidate }
}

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
    ['für schon abgelehnte Scans', [scan('ich', { error: { code: 'qr_unknown' } })], { id: 'ich' }],
    ['ohne Anmeldung', [scan('ich')], null],
  ])('sendet nichts %s', (_name, list, me) => {
    scans = list
    start(useSendScans, me)
    vi.advanceTimersByTime(30_000)
    expect(sendScans).not.toHaveBeenCalled()
  })

  it.each([
    ['einer Antwort', undefined, qk.leadArea(7)],
    ['einer Ablehnung', new ApiRequestError(409, 'not_checked_in'), qk.leadArea(7)],
    ['einer abgelaufenen Sitzung', new ApiRequestError(401, 'unauthorized'), qk.me],
    ['einem entzogenen Bereich', new ApiRequestError(403, 'forbidden'), qk.me],
    ['einem Versuch ohne Verbindung', new ApiRequestError(0, 'network'), null],
  ])('lädt nach %s das Richtige neu', async (_name, error, key) => {
    scans = [scan('ich')]
    const { invalidate } = start(useSendScans, { id: 'ich' })
    const onAnswer = vi.mocked(sendScans).mock.calls[0]?.[1]
    act(() => onAnswer?.(scans[0] as QueuedScan, error))
    expect(invalidate.mock.calls.map(([filter]) => filter?.queryKey)).toEqual(key ? [key] : [])
  })
})

describe('useStoredQrReader', () => {
  it.each([
    ['einer Bereichsleitung', { id: '1', isOrga: false, leadAreaIds: [7] }, 1],
    ['der Orga', { id: '1', isOrga: true, leadAreaIds: [] }, 1],
    ['einem Helfer', { id: '1', isOrga: false, leadAreaIds: [] }, 0],
    ['einem Besucher', null, 0],
  ])('lädt den Decoder bei %s passend', (_name, me, times) => {
    start(useStoredQrReader, me)
    expect(storeQrReader).toHaveBeenCalledTimes(times)
  })
})
