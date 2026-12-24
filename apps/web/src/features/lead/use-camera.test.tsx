// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCamera } from './use-camera'

class FakeStream {
  track = Object.assign(new EventTarget(), { stop: vi.fn() })
  getTracks = () => [this.track]
  getVideoTracks = this.getTracks
  get isLive() {
    return this.track.stop.mock.calls.length === 0
  }
}

/** Anfragen an die Kamera, die der Test von Hand beantwortet */
let requests: { allow: () => FakeStream; fail: (name: string) => void }[] = []
const streams: FakeStream[] = []
let visibility = 'visible'

beforeEach(() => {
  requests = []
  streams.length = 0
  visibility = 'visible'
  vi.useFakeTimers()
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility as DocumentVisibilityState)
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: () =>
        new Promise((resolve, reject) => {
          requests.push({
            allow: () => {
              const stream = new FakeStream()
              streams.push(stream)
              resolve(stream)
              return stream
            },
            fail: (name) => reject(new DOMException('', name)),
          })
        }),
    },
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const answer = (i: number, how: (r: (typeof requests)[number]) => void) => act(async () => how(requests[i] as never))
const show = (state: 'visible' | 'hidden') =>
  act(async () => {
    visibility = state
    document.dispatchEvent(new Event('visibilitychange'))
  })

describe('useCamera', () => {
  it('lässt im StrictMode nur die zweite Kamera an', async () => {
    const { result } = renderHook(useCamera, { wrapper: StrictMode })
    expect(requests).toHaveLength(2)
    await answer(0, (r) => r.allow())
    expect(streams[0]?.isLive).toBe(false)
    expect(result.current.stream).toBeNull()
    await answer(1, (r) => r.allow())
    expect(streams[1]?.isLive).toBe(true)
    expect(result.current.stream).toBe(streams[1])
  })

  it('schaltet die Kamera ab, wenn die Erlaubnis erst nach dem Verlassen der Seite kommt', async () => {
    const { unmount } = renderHook(useCamera)
    unmount()
    await answer(0, (r) => r.allow())
    expect(streams[0]?.isLive).toBe(false)
  })

  it('schaltet die Kamera beim Verlassen ab', async () => {
    const { unmount } = renderHook(useCamera)
    await answer(0, (r) => r.allow())
    unmount()
    expect(streams[0]?.isLive).toBe(false)
  })

  it('gibt die Kamera im Hintergrund frei und startet nach kurzer Zeit von selbst wieder', async () => {
    const { result } = renderHook(useCamera)
    await answer(0, (r) => r.allow())
    await show('hidden')
    expect(streams[0]?.isLive).toBe(false)
    expect(result.current).toMatchObject({ stream: null, state: 'paused' })
    vi.advanceTimersByTime(44_000)
    await show('visible')
    await answer(1, (r) => r.allow())
    expect(result.current.stream).toBe(streams[1])
  })

  it('wartet nach längerer Zeit auf ein Tippen, damit iOS nicht von selbst nach der Erlaubnis fragt', async () => {
    const { result } = renderHook(useCamera)
    await answer(0, (r) => r.allow())
    await show('hidden')
    vi.advanceTimersByTime(46_000)
    await show('visible')
    expect(requests).toHaveLength(1)
    expect(result.current.state).toBe('paused')
    await act(async () => void result.current.start())
    expect(requests).toHaveLength(2)
  })

  it('meldet eine ausgefallene Kamera', async () => {
    const { result } = renderHook(useCamera)
    await answer(0, (r) => r.allow())
    await act(async () => void streams[0]?.track.dispatchEvent(new Event('ended')))
    expect(result.current).toMatchObject({ stream: null, state: 'paused' })
  })

  it('lässt den Bildschirm nur an, solange die Kamera läuft', async () => {
    const locks: { release: ReturnType<typeof vi.fn> }[] = []
    let grant = () => {}
    const request = vi.fn(
      () =>
        new Promise((resolve) => {
          grant = () => {
            const lock = { release: vi.fn(async () => undefined) }
            locks.push(lock)
            resolve(lock)
          }
        }),
    )
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } })
    const { unmount } = renderHook(useCamera)
    expect(request).not.toHaveBeenCalled()
    await answer(0, (r) => r.allow())
    expect(request).toHaveBeenCalledWith('screen')
    await act(async () => grant())
    expect(locks[0]?.release).not.toHaveBeenCalled()
    await show('hidden')
    expect(locks[0]?.release).toHaveBeenCalledTimes(1)

    // Die Sperre kommt erst nach dem Verlassen der Seite.
    await show('visible')
    await answer(1, (r) => r.allow())
    unmount()
    await act(async () => grant())
    expect(locks[1]?.release).toHaveBeenCalledTimes(1)
    Reflect.deleteProperty(navigator, 'wakeLock')
  })

  it.each([
    ['NotAllowedError', 'denied'],
    ['NotFoundError', 'missing'],
    ['OverconstrainedError', 'missing'],
    ['NotReadableError', 'failed'],
  ])('meldet %s als %s', async (name, state) => {
    const { result } = renderHook(useCamera)
    await answer(0, (r) => r.fail(name))
    expect(result.current).toMatchObject({ stream: null, state })
  })

  it('meldet, wenn der Browser keinen Zugriff auf Kameras hat', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined })
    const { result } = renderHook(useCamera)
    await act(async () => undefined)
    expect(result.current.state).toBe('missing')
  })
})
