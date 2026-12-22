// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { currentPushEndpoint, disablePushOnDevice, reportPushState } from '../pwa/push'
import { ApiRequestError, del, post } from './client'
import { qk, useChangePassword, useDeleteAccount, useLogout } from './queries'

vi.mock('../pwa/push', () => ({
  currentPushEndpoint: vi.fn(),
  disablePushOnDevice: vi.fn(),
  reportPushState: vi.fn(),
}))
vi.mock('./client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./client')>()),
  post: vi.fn(),
  del: vi.fn(),
}))

const ME = { id: '11111111-1111-4111-8111-111111111111', pushDeviceCount: 1 }
const ENDPOINT = 'https://push.example/abo/1'

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  qc.setQueryData(qk.me, ME)
  qc.setQueryData(qk.myShifts, [{ id: 'a1' }])
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
  return { qc, wrapper }
}

/** Reihenfolge der Aufrufe über alle Mocks hinweg */
let calls: string[] = []

beforeEach(() => {
  calls = []
  vi.mocked(post).mockReset()
  vi.mocked(del).mockReset()
  vi.mocked(reportPushState).mockReset()
  vi.mocked(currentPushEndpoint).mockReset().mockResolvedValue(null)
  vi.mocked(disablePushOnDevice)
    .mockReset()
    .mockImplementation(async () => {
      calls.push('push-im-browser-aus')
    })
})

afterEach(cleanup)

describe('useChangePassword', () => {
  const input = { currentPassword: 'altes-passwort-123', newPassword: 'neues-passwort-456' }

  it('meldet nach dem Passwortwechsel sofort den Push-Status dieses Geräts, ohne die Drosselung abzuwarten', async () => {
    const { qc, wrapper } = setup()
    const invalidate = vi.spyOn(qc, 'invalidateQueries')
    vi.mocked(post).mockResolvedValue(undefined)
    vi.mocked(reportPushState).mockResolvedValue('known')
    const { result } = renderHook(() => useChangePassword(), { wrapper })

    await result.current.mutateAsync(input)

    expect(post).toHaveBeenCalledWith('/me/password', input)
    expect(reportPushState).toHaveBeenCalledWith(ME.id, { force: true })
    // Die Zahl der Geräte mit Push hat sich geändert, das Konto wird neu geladen.
    await vi.waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: qk.me }))
  })

  it('meldet nichts, wenn der Passwortwechsel scheitert', async () => {
    const { wrapper } = setup()
    vi.mocked(post).mockRejectedValue(new ApiRequestError(400, 'invalid_credentials'))
    const { result } = renderHook(() => useChangePassword(), { wrapper })

    await expect(result.current.mutateAsync(input)).rejects.toMatchObject({ code: 'invalid_credentials' })

    expect(reportPushState).not.toHaveBeenCalled()
  })
})

describe('useLogout', () => {
  it('meldet zuerst auf dem Server ab und schickt den Endpoint dieses Geräts mit, schaltet Push im Browser erst danach ab und leert dann den Speicher', async () => {
    const { qc, wrapper } = setup()
    vi.mocked(currentPushEndpoint).mockResolvedValue(ENDPOINT)
    vi.mocked(post).mockImplementation(async (path) => {
      calls.push(path)
      // Solange der Server nicht geantwortet hat, ist auf dem Gerät noch nichts verändert.
      expect(disablePushOnDevice).not.toHaveBeenCalled()
      expect(qc.getQueryData(qk.me)).toEqual(ME)
      return undefined
    })
    const { result } = renderHook(() => useLogout(), { wrapper })

    await result.current.mutateAsync()

    expect(calls).toEqual(['/auth/logout', 'push-im-browser-aus'])
    expect(post).toHaveBeenCalledWith('/auth/logout', { pushEndpoint: ENDPOINT })
    expect(disablePushOnDevice).toHaveBeenCalledWith({ tellServer: false, forgetDevice: true })
    expect(qc.getQueryData(qk.me)).toBeNull()
    expect(qc.getQueryData(qk.myShifts)).toBeUndefined()
  })

  it('schickt ohne Push-Abo keinen Endpoint mit', async () => {
    const { wrapper } = setup()
    vi.mocked(post).mockResolvedValue(undefined)
    const { result } = renderHook(() => useLogout(), { wrapper })

    await result.current.mutateAsync()

    expect(post).toHaveBeenCalledWith('/auth/logout', undefined)
  })

  it('bleibt angemeldet und lässt Push und Speicher unberührt, wenn die Abmeldung den Server nicht erreicht', async () => {
    const { qc, wrapper } = setup()
    vi.mocked(currentPushEndpoint).mockResolvedValue(ENDPOINT)
    vi.mocked(post).mockRejectedValue(new ApiRequestError(0, 'network'))
    const { result } = renderHook(() => useLogout(), { wrapper })

    await expect(result.current.mutateAsync()).rejects.toMatchObject({ code: 'network' })

    expect(disablePushOnDevice).not.toHaveBeenCalled()
    expect(qc.getQueryData(qk.me)).toEqual(ME)
    expect(qc.getQueryData(qk.myShifts)).toEqual([{ id: 'a1' }])
  })
})

describe('useDeleteAccount', () => {
  it('entfernt nach dem Löschen des Kontos das Abo im Browser samt Gerätekennung und leert den Speicher', async () => {
    const { qc, wrapper } = setup()
    vi.mocked(del).mockResolvedValue(undefined)
    const { result } = renderHook(() => useDeleteAccount(), { wrapper })

    await result.current.mutateAsync('e2e-passwort-123')

    expect(del).toHaveBeenCalledWith('/me', { password: 'e2e-passwort-123' })
    expect(disablePushOnDevice).toHaveBeenCalledWith({ tellServer: false, forgetDevice: true })
    expect(qc.getQueryData(qk.me)).toBeNull()
    expect(qc.getQueryData(qk.myShifts)).toBeUndefined()
  })

  it('lässt Push und Speicher unberührt, wenn das Löschen scheitert', async () => {
    const { qc, wrapper } = setup()
    vi.mocked(del).mockRejectedValue(new ApiRequestError(400, 'invalid_credentials'))
    const { result } = renderHook(() => useDeleteAccount(), { wrapper })

    await expect(result.current.mutateAsync('falsch')).rejects.toMatchObject({ code: 'invalid_credentials' })

    expect(disablePushOnDevice).not.toHaveBeenCalled()
    expect(qc.getQueryData(qk.me)).toEqual(ME)
  })
})
