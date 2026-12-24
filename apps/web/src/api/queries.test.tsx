// @vitest-environment jsdom
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook } from '@testing-library/react'
import { del as deleteStored } from 'idb-keyval'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { currentPushEndpoint, disablePushOnDevice, reportPushState } from '../pwa/push'
import { ApiRequestError, del, get, patch, post, put } from './client'
import {
  OFFLINE_CACHE_KEY,
  qk,
  syncAccountAcrossTabs,
  useAttendance,
  useChangePassword,
  useDecide,
  useDeleteAccount,
  useLeadArea,
  useLogin,
  useLogout,
  useMe,
  useQr,
  useRegister,
  useRotateQr,
  useSaveAvailability,
  useSavePreferences,
  useUpdateProfile,
} from './queries'
import { createQueryClient } from './query-client'
import { forgetScans } from './scan-queue'

vi.mock('../pwa/push', () => ({
  currentPushEndpoint: vi.fn(),
  disablePushOnDevice: vi.fn(),
  reportPushState: vi.fn(),
}))
vi.mock('./client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./client')>()),
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
}))
vi.mock('./scan-queue', () => ({ forgetScans: vi.fn() }))
vi.mock('idb-keyval', () => ({ del: vi.fn() }))

const ME = { id: '11111111-1111-4111-8111-111111111111', pushDeviceCount: 1 }
const OTHER = { id: '22222222-2222-4222-8222-222222222222', pushDeviceCount: 0 }
const ENDPOINT = 'https://push.example/abo/1'

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  qc.setQueryData(qk.me, ME)
  qc.setQueryData(qk.myShifts, [{ id: 'a1' }])
  qc.setQueryData(qk.qr, 'code-des-ersten-kontos')
  qc.setQueryData(qk.shifts, [{ id: 1, myStatus: 'confirmed' }])
  qc.setQueryData(qk.areas, [{ id: 1, contactInfo: 'nur für Angemeldete' }])
  qc.setQueryData(qk.festival, { id: 1 })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
  return { qc, wrapper }
}

/** Prüft, dass vom bisherigen Konto nichts übrig ist und Öffentliches erhalten bleibt. */
function expectPersonalDataGone(qc: QueryClient) {
  for (const key of [qk.myShifts, qk.qr, qk.shifts, qk.areas])
    expect(qc.getQueryData(key), key.join('/')).toBeUndefined()
  expect(qc.getQueryData(qk.festival)).toEqual({ id: 1 })
}

/** Antwort, die der Test von Hand auslöst */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

/** Reihenfolge der Aufrufe über alle Mocks hinweg */
let calls: string[] = []

beforeEach(() => {
  calls = []
  vi.mocked(get).mockReset()
  vi.mocked(post).mockReset()
  vi.mocked(patch).mockReset()
  vi.mocked(put).mockReset()
  vi.mocked(del).mockReset()
  vi.mocked(deleteStored).mockReset().mockResolvedValue(undefined)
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
    await vi.waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: qk.me, exact: true }))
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
    expectPersonalDataGone(qc)
    expect(deleteStored).toHaveBeenCalledWith(OFFLINE_CACHE_KEY)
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
    expectPersonalDataGone(qc)
    expect(deleteStored).toHaveBeenCalledWith(OFFLINE_CACHE_KEY)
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

describe('useLogin und useRegister', () => {
  const logins = [
    ['useLogin', useLogin, { email: 'b@example.org', password: 'e2e-passwort-123' }],
    ['useRegister', useRegister, {}],
  ] as const

  it.each(logins)('%s übernimmt das neue Konto und entfernt alle Daten des bisherigen', async (_name, hook, input) => {
    const { qc, wrapper } = setup()
    vi.mocked(post).mockResolvedValue({ user: OTHER })
    const { result } = renderHook(() => (hook as typeof useRegister)(), { wrapper })

    await result.current.mutateAsync(input)

    expect(qc.getQueryData(qk.me)).toEqual(OTHER)
    expectPersonalDataGone(qc)
    expect(deleteStored).toHaveBeenCalledWith(OFFLINE_CACHE_KEY)
  })

  it.each(logins)(
    '%s meldet sofort den Push-Status, auch wenn dieselbe Person schon angemeldet schien',
    async (_name, hook, input) => {
      const { wrapper } = setup()
      vi.mocked(post).mockResolvedValue({ user: ME })
      const { result } = renderHook(() => (hook as typeof useRegister)(), { wrapper })

      await result.current.mutateAsync(input)

      expect(vi.mocked(reportPushState).mock.calls).toEqual([[ME.id, { force: true }]])
    },
  )

  it('gelingt auch, wenn der Browser den Offline-Speicher nicht bereitstellt', async () => {
    const { qc, wrapper } = setup()
    vi.mocked(deleteStored).mockImplementation(() => {
      throw new ReferenceError('indexedDB is not defined')
    })
    vi.mocked(post).mockResolvedValue({ user: OTHER })
    const { result } = renderHook(() => useLogin(), { wrapper })

    await result.current.mutateAsync({ email: 'b@example.org', password: 'e2e-passwort-123' })

    expect(qc.getQueryData(qk.me)).toEqual(OTHER)
    expectPersonalDataGone(qc)
  })

  it('lässt eine Abfrage des Kontos, die vor der Anmeldung begann, das neue Konto nicht überschreiben', async () => {
    const { qc, wrapper } = setup()
    const before = deferred<{ user: null }>()
    vi.mocked(get).mockReturnValue(before.promise)
    vi.mocked(post).mockResolvedValue({ user: OTHER })
    const { result } = renderHook(() => ({ me: useMe({ alwaysFresh: true }), login: useLogin() }), { wrapper })
    expect(get).toHaveBeenCalledWith('/auth/me')

    await result.current.login.mutateAsync({ email: 'b@example.org', password: 'e2e-passwort-123' })
    qc.setQueryData(qk.qr, 'code-des-neuen-kontos')
    before.resolve({ user: null })
    await new Promise((resolve) => setTimeout(resolve))

    expect(qc.getQueryData(qk.me)).toEqual(OTHER)
    expect(qc.getQueryData(qk.qr)).toBe('code-des-neuen-kontos')
  })
})

describe('useMe', () => {
  it.each([
    ['die Sitzung beendet ist', null],
    ['ein anderes Konto angemeldet ist', OTHER],
  ])('entfernt die Daten des bisherigen Kontos, wenn laut Server %s', async (_name, user) => {
    const { qc, wrapper } = setup()
    vi.mocked(get).mockResolvedValue({ user })
    renderHook(() => useMe({ alwaysFresh: true }), { wrapper })

    await vi.waitFor(() => expect(qc.getQueryData(qk.me)).toEqual(user))
    expectPersonalDataGone(qc)
    expect(deleteStored).toHaveBeenCalledWith(OFFLINE_CACHE_KEY)
  })

  it('räumt ohne Sitzung auch Reste auf, zu denen kein Konto mehr gespeichert ist', async () => {
    const { qc, wrapper } = setup()
    qc.removeQueries({ queryKey: qk.me, exact: true })
    vi.mocked(get).mockResolvedValue({ user: null })
    renderHook(() => useMe(), { wrapper })

    await vi.waitFor(() => expect(qc.getQueryData(qk.me)).toBeNull())
    expect(qc.getQueryData(qk.qr)).toBeUndefined()
    expect(qc.getQueryData(qk.myShifts)).toBeUndefined()
  })

  it.each([
    ['dasselbe Konto angemeldet ist', () => Promise.resolve({ user: { ...ME, pushDeviceCount: 2 } })],
    ['der Server nicht erreichbar ist', () => Promise.reject(new ApiRequestError(0, 'network'))],
  ])('behält alles, wenn %s', async (_name, answer) => {
    const { qc, wrapper } = setup()
    vi.mocked(get).mockImplementation(answer)
    const { result } = renderHook(() => useMe({ alwaysFresh: true }), { wrapper })

    await vi.waitFor(() => expect(result.current.fetchStatus).toBe('idle'))
    expect(get).toHaveBeenCalledTimes(1)
    expect(result.current.data?.id).toBe(ME.id)
    expect(qc.getQueryData(qk.myShifts)).toEqual([{ id: 'a1' }])
    expect(qc.getQueryData(qk.qr)).toBe('code-des-ersten-kontos')
    expect(deleteStored).not.toHaveBeenCalled()
  })
})

describe('Rechte einer Bereichsleitung', () => {
  it('entfernt beim Laden des Kontos Bereiche, die die Person nicht mehr leitet', async () => {
    const { qc, wrapper } = setup()
    qc.setQueryData(qk.leadArea(7), 'Bar')
    qc.setQueryData(qk.leadArea(8), 'Küche')
    vi.mocked(get).mockResolvedValue({ user: { ...ME, isOrga: false, leadAreaIds: [8] } })
    renderHook(() => useMe({ alwaysFresh: true }), { wrapper })
    await vi.waitFor(() => expect(qc.getQueryData(qk.leadArea(7))).toBeUndefined())
    expect(qc.getQueryData(qk.leadArea(8))).toBe('Küche')
  })

  it('lässt der Orga alle Bereiche', async () => {
    const { qc, wrapper } = setup()
    qc.setQueryData(qk.leadArea(7), 'Bar')
    const orga = { ...ME, isOrga: true, leadAreaIds: [], pushDeviceCount: 5 }
    vi.mocked(get).mockResolvedValue({ user: orga })
    renderHook(() => useMe({ alwaysFresh: true }), { wrapper })
    await vi.waitFor(() => expect(qc.getQueryData(qk.me)).toEqual(orga))
    expect(qc.getQueryData(qk.leadArea(7))).toBe('Bar')
  })
})

describe('Wartende Scans', () => {
  it('verschwinden beim Abmelden und Löschen des Kontos', async () => {
    for (const [hook, input] of [
      [useLogout, undefined],
      [useDeleteAccount, 'passwort'],
    ] as const) {
      vi.mocked(forgetScans).mockClear()
      const { wrapper } = setup()
      const { result } = renderHook(() => (hook as () => { mutateAsync: (i: unknown) => Promise<unknown> })(), {
        wrapper,
      })
      await result.current.mutateAsync(input)
      expect(forgetScans).toHaveBeenCalledExactlyOnceWith(ME.id)
    }
  })

  it('bleiben, wenn nur die Sitzung endet', async () => {
    vi.mocked(forgetScans).mockClear()
    const { qc, wrapper } = setup()
    vi.mocked(get).mockResolvedValue({ user: null })
    renderHook(() => useMe({ alwaysFresh: true }), { wrapper })
    await vi.waitFor(() => expect(qc.getQueryData(qk.me)).toBeNull())
    expect(forgetScans).not.toHaveBeenCalled()
  })
})

describe('syncAccountAcrossTabs', () => {
  /** Verbindet alle Instanzen mit demselben Namen wie der Browser: Die sendende bekommt ihre Nachricht nicht selbst. */
  class FakeChannel {
    static all: FakeChannel[] = []
    onmessage: (() => void) | null = null
    constructor(readonly name: string) {
      FakeChannel.all.push(this)
    }
    postMessage() {
      for (const c of FakeChannel.all) if (c !== this && c.name === this.name) c.onmessage?.()
    }
  }

  /** Zweiter Tab: zählt die Meldungen und kann selbst eine schicken. */
  function secondTab() {
    const channel = new FakeChannel(FakeChannel.all[0]?.name ?? '')
    const received = vi.fn()
    channel.onmessage = received
    return { channel, received }
  }

  beforeEach(() => {
    FakeChannel.all = []
    vi.stubGlobal('BroadcastChannel', FakeChannel)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('meldet jeden Kontowechsel einmal an die anderen Tabs', async () => {
    const { qc, wrapper } = setup()
    syncAccountAcrossTabs(qc)
    const { received } = secondTab()
    vi.mocked(post).mockResolvedValue({ user: OTHER })
    const { result } = renderHook(() => ({ login: useLogin(), logout: useLogout() }), { wrapper })

    await result.current.login.mutateAsync({ email: 'b@example.org', password: 'e2e-passwort-123' })
    expect(received).toHaveBeenCalledTimes(1)
    await result.current.logout.mutateAsync()
    expect(received).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['abmeldet', null],
    ['mit einem anderen Konto anmeldet', OTHER],
  ])(
    'verwirft die Daten und lädt das Konto neu, wenn sich ein anderer Tab %s, ohne zurückzumelden',
    async (_name, user) => {
      const { qc, wrapper } = setup()
      syncAccountAcrossTabs(qc)
      const { channel, received } = secondTab()
      const answer = deferred<{ user: typeof user }>()
      vi.mocked(get).mockReturnValue(answer.promise)
      const { result } = renderHook(() => useMe(), { wrapper })
      expect(result.current.data).toEqual(ME)

      channel.postMessage()

      // Schon bevor der Server geantwortet hat, zeigt der Tab nichts mehr vom bisherigen Konto.
      expectPersonalDataGone(qc)
      await vi.waitFor(() => expect(result.current.data).toBeUndefined())
      answer.resolve({ user })
      await vi.waitFor(() => expect(result.current.data).toEqual(user))
      expect(received).not.toHaveBeenCalled()
    },
  )

  it('stört die App nicht, wenn der Browser keinen BroadcastChannel kennt', async () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    const { qc } = setup()
    expect(() => syncAccountAcrossTabs(qc)).not.toThrow()
  })
})

describe('useUpdateProfile', () => {
  it('lässt eine Abfrage des Kontos von vor dem Speichern den gespeicherten Stand nicht überschreiben', async () => {
    const { qc, wrapper } = setup()
    const before = deferred<{ user: typeof ME }>()
    vi.mocked(get).mockReturnValue(before.promise)
    vi.mocked(patch).mockResolvedValue({ user: { ...ME, phone: '+49 000 2' } })
    const { result } = renderHook(() => ({ me: useMe({ alwaysFresh: true }), update: useUpdateProfile() }), { wrapper })

    await result.current.update.mutateAsync({ phone: '+49 000 2' })
    before.resolve({ user: { ...ME, phone: '+49 000 1' } as typeof ME })
    await new Promise((resolve) => setTimeout(resolve))

    expect(qc.getQueryData(qk.me)).toMatchObject({ phone: '+49 000 2' })
  })
})

/** Alle Änderungen, deren Antwort die App ohne neues Laden übernimmt */
const useChanges = () => ({
  phone: useUpdateProfile(),
  qr: useRotateQr(),
  preferences: useSavePreferences(),
  availability: useSaveAvailability(),
})

describe('Antwort auf eine Änderung an den eigenen Daten', () => {
  const SLOT = { kind: 'festival' as const, startsAt: '2027-08-13T10:00:00.000Z', endsAt: '2027-08-13T12:00:00.000Z' }
  type Changes = ReturnType<typeof useChanges>
  const CASES: [string, readonly string[], (changes: Changes) => Promise<unknown>, unknown, unknown][] = [
    [
      'Meine Daten',
      qk.me,
      (c) => c.phone.mutateAsync({ phone: '+49 000 2' }),
      { user: { ...ME, phone: '+49 000 2' } },
      { ...ME, phone: '+49 000 2' },
    ],
    ['QR-Code', qk.qr, (c) => c.qr.mutateAsync(), { payload: 'neuer-code' }, 'neuer-code'],
    [
      'Wunschbereiche',
      qk.preferences,
      (c) => c.preferences.mutateAsync((saved) => [...saved, 1]),
      { areaIds: [1] },
      [1],
    ],
    [
      'Verfügbarkeit',
      qk.availability,
      (c) => c.availability.mutateAsync((saved) => [...saved, SLOT]),
      { slots: [SLOT] },
      [SLOT],
    ],
  ]

  it.each(CASES)('%s: steht sofort da', async (_name, key, change, response, stored) => {
    const { qc, wrapper } = setup()
    for (const send of [post, put, patch]) vi.mocked(send).mockResolvedValue(response)
    vi.mocked(get).mockResolvedValue({ areaIds: [], slots: [] })
    const { result } = renderHook(useChanges, { wrapper })

    await change(result.current)

    expect(qc.getQueryData(key)).toEqual(stored)
  })

  it.each(CASES)('%s: landet nicht bei einem inzwischen anderen Konto', async (_name, key, change, response) => {
    const { qc, wrapper } = setup()
    const answer = deferred<unknown>()
    for (const send of [post, put, patch]) vi.mocked(send).mockReturnValue(answer.promise)
    vi.mocked(get).mockResolvedValue({ areaIds: [], slots: [] })
    const { result } = renderHook(useChanges, { wrapper })

    const done = change(result.current)
    await vi.waitFor(() => expect([post, put, patch].flatMap((send) => vi.mocked(send).mock.calls)).toHaveLength(1))
    // Ein anderer Tab hat das Konto gewechselt, dieser hat es schon übernommen.
    qc.setQueryData(qk.me, OTHER)
    qc.removeQueries({ queryKey: ['me'], predicate: (query) => query.queryKey.length > 1 })
    answer.resolve(response)
    await done

    expect(qc.getQueryData(qk.me)).toEqual(OTHER)
    if (key !== qk.me) expect(qc.getQueryData(key)).toBeUndefined()
  })
})

describe('Kontowechsel, während vor dem Speichern noch geladen wird', () => {
  it.each([
    ['Wunschbereiche', (c: ReturnType<typeof useChanges>) => c.preferences.mutateAsync((saved) => [...saved, 1])],
    ['Verfügbarkeit', (c: ReturnType<typeof useChanges>) => c.availability.mutateAsync((saved) => saved)],
  ])('%s: überschreibt nicht die Daten des anderen Kontos', async (_name, change) => {
    const { qc, wrapper } = setup()
    const answer = deferred<unknown>()
    vi.mocked(get).mockReturnValue(answer.promise)
    const { result } = renderHook(useChanges, { wrapper })

    const done = change(result.current)
    await vi.waitFor(() => expect(get).toHaveBeenCalled())
    qc.setQueryData(qk.me, OTHER)
    answer.resolve({ areaIds: [2], slots: [] })

    await expect(done).rejects.toThrow('unauthorized')
    expect(put).not.toHaveBeenCalled()
  })
})

describe('useQr', () => {
  it('zeigt den gespeicherten Code sofort und lädt trotzdem nach, weil ihn ein anderes Gerät erneuert haben kann', async () => {
    const { wrapper } = setup()
    vi.mocked(get).mockResolvedValue({ payload: 'auf-einem-anderen-geraet-erneuert' })
    const { result } = renderHook(() => useQr(), { wrapper })
    expect(result.current.data).toBe('code-des-ersten-kontos')
    await vi.waitFor(() => expect(result.current.data).toBe('auf-einem-anderen-geraet-erneuert'))
  })

  it('behält den gespeicherten Code ohne Verbindung', async () => {
    const { wrapper } = setup()
    vi.mocked(get).mockRejectedValue(new ApiRequestError(0, 'network'))
    const { result } = renderHook(() => useQr(), { wrapper })
    await vi.waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.data).toBe('code-des-ersten-kontos')
  })
})

describe('Einträge der Bereichsleitung ohne Verbindung', () => {
  afterEach(() => onlineManager.setOnline(true))

  // Mit den Einstellungen der App: Ohne Wiederholungen fiele nicht auf, dass das Nachladen auf eine Verbindung wartet.
  it.each([
    ['Check-in', () => useAttendance(7), { id: 'a', type: 'check_in' }],
    ['Freigabe', () => useDecide(7), { id: 'a', approve: true }],
  ])('melden beim %s sofort, dass es nicht ging', async (_name, useChange, input) => {
    const lost = new ApiRequestError(0, 'network')
    const qc = createQueryClient()
    qc.setQueryData(qk.leadArea(7), { shifts: [] })
    vi.mocked(get).mockRejectedValue(lost)
    vi.mocked(post).mockRejectedValue(lost)
    onlineManager.setOnline(false)
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    )
    const use = () => ({ area: useLeadArea(7), change: useChange() as ReturnType<typeof useAttendance> })
    const { result } = renderHook(use, { wrapper })
    act(() => result.current.change.mutate(input as Parameters<typeof result.current.change.mutate>[0]))
    await vi.waitFor(() => expect(result.current.change.error).toBe(lost))
    expect(result.current.change.isPending).toBe(false)

    // Mit Verbindung lädt die Übersicht von selbst nach.
    const area = { shifts: [{ id: 1, assignments: [] }] }
    vi.mocked(get).mockResolvedValue(area)
    act(() => onlineManager.setOnline(true))
    // Vor der ersten Wiederholung wartet TanStack Query eine Sekunde, genauso lange wie waitFor ohne Angabe.
    await vi.waitFor(() => expect(result.current.area.data).toEqual(area), 3_000)
  })
})
