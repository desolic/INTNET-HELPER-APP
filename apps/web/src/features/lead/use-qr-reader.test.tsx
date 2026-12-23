// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadQrReader, readQr } from '../../lib/qr-reader'
import { useQrReader } from './use-qr-reader'

vi.mock('../../lib/qr-reader', () => ({ loadQrReader: vi.fn(), readQr: vi.fn() }))

const video = { current: document.createElement('video') }
const stream = {} as MediaStream
/** Was gerade vor der Kamera ist */
let inView: string | null = null

beforeEach(() => {
  vi.useFakeTimers()
  inView = null
  vi.mocked(loadQrReader).mockReset().mockResolvedValue(vi.fn())
  vi.mocked(readQr)
    .mockReset()
    .mockImplementation(async () => inView)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

describe('useQrReader', () => {
  it('meldet einen Code einmal, solange er im Bild bleibt, und danach erst nach 2 Sekunden Pause wieder', async () => {
    const seen: string[] = []
    renderHook(() => useQrReader(video, stream, (text) => seen.push(text)))
    inView = 'a'
    await wait(10_000)
    expect(seen).toEqual(['a'])
    // Ein verwackeltes Bild zwischendurch ist keine Pause.
    inView = null
    await wait(1_500)
    inView = 'a'
    await wait(500)
    expect(seen).toEqual(['a'])
    inView = null
    await wait(2_500)
    inView = 'a'
    await wait(500)
    expect(seen).toEqual(['a', 'a'])
    inView = 'b'
    await wait(500)
    expect(seen).toEqual(['a', 'a', 'b'])
  })

  it('macht nach einem unlesbaren Bild weiter und hört beim Verlassen auf', async () => {
    const onCode = vi.fn()
    vi.mocked(readQr).mockRejectedValueOnce(new Error('kaputtes Bild'))
    const { unmount } = renderHook(() => useQrReader(video, stream, onCode))
    inView = 'a'
    await wait(500)
    expect(onCode).toHaveBeenCalledTimes(1)
    unmount()
    const reads = vi.mocked(readQr).mock.calls.length
    await wait(1_000)
    expect(readQr).toHaveBeenCalledTimes(reads)
  })

  it('meldet einen fehlenden Decoder und lädt ihn nach', async () => {
    vi.mocked(loadQrReader).mockRejectedValueOnce(new Error('offline'))
    const onCode = vi.fn()
    inView = 'a'
    const { result } = renderHook(() => useQrReader(video, stream, onCode))
    await wait(100)
    expect(result.current).toBe(true)
    expect(onCode).not.toHaveBeenCalled()
    await wait(3_000)
    expect(result.current).toBe(false)
    expect(onCode).toHaveBeenCalledWith('a')
  })
})
