// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useServiceWorker } from './register'

const workbox = vi.hoisted(() => ({
  listeners: {} as Record<string, () => void>,
  messageSkipWaiting: vi.fn(),
}))
vi.mock('workbox-window', () => ({
  Workbox: class {
    addEventListener(type: string, listener: () => void) {
      workbox.listeners[type] = listener
    }
    register = async () => undefined
    messageSkipWaiting = workbox.messageSkipWaiting
  },
}))

const reload = vi.fn()
/** Wartende neue Version, null wenn keine (mehr) wartet */
let waiting: object | null = null

beforeEach(() => {
  reload.mockReset()
  workbox.messageSkipWaiting.mockReset()
  waiting = {}
  vi.stubEnv('PROD', true)
  vi.stubGlobal('location', { reload })
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: async () => ({ waiting }) },
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'serviceWorker')
})

/** Zeigt den Hinweis auf eine neue Version. */
function showUpdate() {
  const { result } = renderHook(() => useServiceWorker())
  act(() => workbox.listeners.waiting?.())
  expect(result.current.updateReady).toBe(true)
  return result.current
}

describe('Jetzt aktualisieren', () => {
  it('lädt sofort neu, wenn ein anderer Tab die neue Version schon aktiviert hat', async () => {
    const { applyUpdate } = showUpdate()
    // Der andere Tab aktualisiert: Diese Seite bekommt die neue Version, lädt aber nicht von selbst neu.
    waiting = null
    workbox.listeners.controlling?.()
    expect(reload).not.toHaveBeenCalled()

    await applyUpdate()

    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('aktiviert die wartende neue Version und lädt erst neu, wenn sie übernommen hat', async () => {
    const { applyUpdate } = showUpdate()

    await applyUpdate()

    expect(workbox.messageSkipWaiting).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()
    workbox.listeners.controlling?.()
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
