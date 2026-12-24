// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadQrReader, readQr } from '../../lib/qr-reader'
import { createCodeFilter, useQrReader } from './use-qr-reader'

vi.mock('../../lib/qr-reader', () => ({ loadQrReader: vi.fn(), readQr: vi.fn() }))

const video = { current: document.createElement('video') }
const stream = {} as MediaStream
const helper = (name: string) => `ROA1:${name.padEnd(24, '0')}`
const [A, B] = [helper('a'), helper('b')]
const POSTER = 'https://example.org'
/** Was gerade vor der Kamera ist */
let inView: string[] = []

beforeEach(() => {
  vi.useFakeTimers()
  inView = []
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

describe('createCodeFilter', () => {
  /** Bilder alle 100 ms, liefert Zeitpunkt und Code je Meldung */
  function run(frames: string[][]) {
    const filter = createCodeFilter()
    return frames.flatMap((texts, i) => {
      const code = filter(texts, i * 100)
      return code === undefined ? [] : [[i * 100, code]]
    })
  }
  const times = <T,>(n: number, value: (i: number) => T) => Array.from({ length: n }, (_, i) => value(i))

  it('meldet zwei Codes, die abwechselnd erkannt werden, je einmal', () => {
    expect(run(times(100, (i) => [i % 2 ? B : A]))).toEqual([
      [0, A],
      [1100, B],
    ])
  })

  it('meldet zwei Codes in einem Bild nacheinander, damit sich das erste Ergebnis lesen lässt', () => {
    expect(run(times(50, () => [A, B]))).toEqual([
      [0, A],
      [1000, B],
    ])
  })

  it('zieht den Code eines Helfers jedem anderen im Bild vor', () => {
    expect(run(times(50, () => [POSTER, A]))).toEqual([[0, A]])
    // Das Plakat dahinter bleibt noch kurz im Bild, wenn das Handy weg ist.
    expect(run([...times(20, () => [POSTER, A]), ...times(20, () => [POSTER])])).toEqual([[0, A]])
    expect(run(times(5, () => [POSTER]))).toEqual([[0, POSTER]])
  })
})

describe('useQrReader', () => {
  it('meldet einen Code einmal, solange er im Bild bleibt, und danach erst nach 2 Sekunden Pause wieder', async () => {
    const seen: string[] = []
    renderHook(() => useQrReader(video, stream, (text) => seen.push(text)))
    inView = [A]
    await wait(10_000)
    expect(seen).toEqual([A])
    // Ein verwackeltes Bild zwischendurch ist keine Pause.
    inView = []
    await wait(1_500)
    inView = [A]
    await wait(500)
    expect(seen).toEqual([A])
    inView = []
    await wait(2_500)
    inView = [A]
    await wait(500)
    expect(seen).toEqual([A, A])
    inView = [B]
    await wait(1_000)
    expect(seen).toEqual([A, A, B])
  })

  it('macht nach einem unlesbaren Bild weiter und hört beim Verlassen auf', async () => {
    const onCode = vi.fn()
    vi.mocked(readQr).mockRejectedValueOnce(new Error('kaputtes Bild'))
    const { unmount } = renderHook(() => useQrReader(video, stream, onCode))
    inView = [A]
    await wait(500)
    expect(onCode).toHaveBeenCalledTimes(1)
    unmount()
    const reads = vi.mocked(readQr).mock.calls.length
    await wait(1_000)
    expect(readQr).toHaveBeenCalledTimes(reads)
  })

  it('meldet auch einen Decoder, der bei schwachem Empfang lange lädt, und bricht das Laden nicht ab', async () => {
    vi.mocked(loadQrReader).mockImplementationOnce(
      () => new Promise((resolve) => setTimeout(() => resolve(vi.fn() as never), 60_000)),
    )
    const onCode = vi.fn()
    inView = [A]
    const { result } = renderHook(() => useQrReader(video, stream, onCode))
    await wait(900)
    expect(result.current).toBe(false)
    await wait(100)
    expect(result.current).toBe(true)
    await wait(58_900)
    expect(onCode).not.toHaveBeenCalled()
    await wait(100)
    expect(result.current).toBe(false)
    expect(onCode).toHaveBeenCalledWith(A)
    expect(loadQrReader).toHaveBeenCalledTimes(1)
    await wait(5_000)
    expect(result.current).toBe(false)
  })

  it('meldet einen fehlenden Decoder und lädt ihn nach', async () => {
    vi.mocked(loadQrReader).mockRejectedValueOnce(new Error('offline'))
    const onCode = vi.fn()
    inView = [A]
    const { result } = renderHook(() => useQrReader(video, stream, onCode))
    await wait(100)
    expect(result.current).toBe(true)
    expect(onCode).not.toHaveBeenCalled()
    await wait(3_000)
    expect(result.current).toBe(false)
    expect(onCode).toHaveBeenCalledWith(A)
    await wait(2_000)
    expect(result.current).toBe(false)
  })
})
