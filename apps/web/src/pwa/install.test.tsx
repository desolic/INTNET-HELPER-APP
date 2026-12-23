// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useInstallPrompt, watchInstallPrompt } from './install'

let loggedIn = false

/** Ereignis, wie Chrome es auslöst */
function browserOffersInstall() {
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: vi.fn(async () => undefined),
  })
  act(() => void window.dispatchEvent(event))
  return event
}

beforeAll(() => watchInstallPrompt(() => loggedIn))
beforeEach(() => {
  loggedIn = false
  act(() => void window.dispatchEvent(new Event('appinstalled')))
})
afterEach(cleanup)

describe('Installationshinweis auf Android', () => {
  it('kennt auch ein Ereignis, das vor dem Öffnen des Helferbereichs kam', async () => {
    const event = browserOffersInstall()
    const { result } = renderHook(() => useInstallPrompt())
    expect(result.current.canPrompt).toBe(true)

    await act(() => result.current.prompt())

    expect(event.prompt).toHaveBeenCalledTimes(1)
    expect(result.current.canPrompt).toBe(false)
  })

  it('zeigt ein Ereignis an, das erst im Helferbereich kommt, und verwirft es nach der Installation', () => {
    const { result } = renderHook(() => useInstallPrompt())
    expect(result.current.canPrompt).toBe(false)
    browserOffersInstall()
    expect(result.current.canPrompt).toBe(true)
    act(() => void window.dispatchEvent(new Event('appinstalled')))
    expect(result.current.canPrompt).toBe(false)
  })

  it('unterdrückt den eigenen Hinweis des Browsers nur für Angemeldete', () => {
    expect(browserOffersInstall().defaultPrevented).toBe(false)
    loggedIn = true
    expect(browserOffersInstall().defaultPrevented).toBe(true)
  })

  it('bleibt nach einer abgelehnten Abfrage nicht stehen', async () => {
    const event = browserOffersInstall()
    event.prompt.mockRejectedValue(new DOMException('', 'InvalidStateError'))
    const { result } = renderHook(() => useInstallPrompt())
    await act(() => result.current.prompt())
    expect(result.current.canPrompt).toBe(false)
  })
})
