// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/client')>()),
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
}))

const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '22222222-2222-4222-8222-222222222222'
const ENDPOINT = 'https://push.example/abo/1'
const PUSH_USER_KEY = 'roa.pushUser'
const INSTALLATION_KEY = 'roa.installationId'
const STORED_INSTALLATION = '33333333-3333-4333-8333-333333333333'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function keyBytes(fill: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array(65).fill(fill)
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

const SERVER_KEY = base64url(keyBytes(1))

/** Stellt die Browser-Schnittstellen bereit, die pwa/push.ts nutzt. `subscription: true` = Abo mit dem Serverschlüssel. */
function fakeBrowser(options: { subscription?: boolean; keyFill?: number; permission?: NotificationPermission } = {}) {
  const subscription = {
    endpoint: ENDPOINT,
    options: { applicationServerKey: keyBytes(options.keyFill ?? 1).buffer },
    toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: 'p', auth: 'a' } }),
    unsubscribe: vi.fn(async () => {
      current = null
      return true
    }),
  }
  let current: typeof subscription | null = options.subscription ? subscription : null
  const pushManager = {
    getSubscription: vi.fn(async () => current),
    subscribe: vi.fn(async (_options: PushSubscriptionOptionsInit) => {
      current = subscription
      return subscription
    }),
  }
  let swReady: () => void = () => undefined
  const ready = new Promise<{ pushManager: typeof pushManager }>((resolve) => {
    swReady = () => resolve({ pushManager })
  })
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: async () => ({ pushManager }), ready },
  })
  vi.stubGlobal('PushManager', class {})
  const notification = { permission: options.permission ?? 'granted' }
  vi.stubGlobal('Notification', notification)
  return {
    subscription,
    pushManager,
    /** Macht den Service Worker bereit. Nur in der gebauten App wartet push.ts darauf. */
    swReady,
    /** Ändert die Erlaubnis in den Einstellungen. Der Browser verwirft das Abo, wenn sie nicht mehr erteilt ist. */
    setPermission: (permission: NotificationPermission) => {
      notification.permission = permission
      if (permission !== 'granted') current = null
    },
  }
}

/** Die App kommt wieder in den Vordergrund (jsdom meldet die Seite immer als sichtbar). */
function toForeground() {
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

/** Promise, das der Test selbst abschließt, z. B. für eine Antwort, die noch aussteht. */
function pending<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

/** Lädt das Modul neu, damit kein gemerkter Stand aus einem anderen Test übrig ist. */
async function load() {
  vi.resetModules()
  const client = await import('../api/client')
  const push = await import('./push')
  return {
    push,
    get: vi.mocked(client.get),
    post: vi.mocked(client.post),
    put: vi.mocked(client.put),
    ApiRequestError: client.ApiRequestError,
  }
}

/** Umgebung für den Hook usePush: Der Server nennt SERVER_KEY als seinen öffentlichen Schlüssel. */
function hookWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: qc }, children)
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  Reflect.deleteProperty(navigator, 'serviceWorker')
})

describe('reportPushState: Abo eines anderen Kontos', () => {
  it('meldet das Abo im Browser ab, wenn der Server es für die angemeldete Person nicht kennt und ein anderes Konto es eingeschaltet hat', async () => {
    const { subscription } = fakeBrowser({ subscription: true })
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    const { push, post, put } = await load()
    post.mockResolvedValue({ known: false, publicKey: SERVER_KEY })

    expect(await push.reportPushState(USER_B)).toBe('absent')

    expect(post).toHaveBeenCalledWith('/push/state', expect.objectContaining({ endpoint: ENDPOINT }))
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(PUSH_USER_KEY)).toBeNull()
    expect(put).not.toHaveBeenCalled()
  })

  it('meldet ein Abo ab, das der Server nicht kennt und das sich keinem Konto zuordnen lässt', async () => {
    const { subscription } = fakeBrowser({ subscription: true })
    const { push, post, put } = await load()
    post.mockResolvedValue({ known: false, publicKey: SERVER_KEY })

    expect(await push.reportPushState(USER_B)).toBe('absent')

    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1)
    expect(put).not.toHaveBeenCalled()
  })

  it('trägt das Abo wieder ein, wenn die angemeldete Person es selbst eingeschaltet hatte', async () => {
    const { subscription } = fakeBrowser({ subscription: true })
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    const { push, post, put } = await load()
    post.mockResolvedValue({ known: false, publicKey: SERVER_KEY })
    put.mockResolvedValue(undefined)

    expect(await push.reportPushState(USER_A)).toBe('known')

    expect(subscription.unsubscribe).not.toHaveBeenCalled()
    expect(put).toHaveBeenCalledWith('/push/subscription', {
      subscription: subscription.toJSON(),
      installationId: expect.stringMatching(UUID),
    })
    expect(localStorage.getItem(PUSH_USER_KEY)).toBe(USER_A)
  })

  it('lässt ein Abo stehen, das der Server der angemeldeten Person zuordnet', async () => {
    const { subscription } = fakeBrowser({ subscription: true })
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    const { push, post, put } = await load()
    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })

    expect(await push.reportPushState(USER_B)).toBe('known')

    expect(subscription.unsubscribe).not.toHaveBeenCalled()
    expect(put).not.toHaveBeenCalled()
    expect(localStorage.getItem(PUSH_USER_KEY)).toBe(USER_A)
  })

  it('meldet nach einem Kontowechsel sofort neu, statt die Meldung für das vorige Konto weiterzuverwenden', async () => {
    const { subscription } = fakeBrowser({ subscription: true })
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    const { push, post } = await load()
    post.mockResolvedValueOnce({ known: true, publicKey: SERVER_KEY })
    expect(await push.reportPushState(USER_A)).toBe('known')
    post.mockResolvedValue({ known: false, publicKey: SERVER_KEY })

    expect(await push.reportPushState(USER_B)).toBe('absent')

    expect(post).toHaveBeenCalledTimes(2)
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1)
  })
})

describe('currentPushEndpoint', () => {
  it('liefert den Endpoint des Abos in diesem Browser', async () => {
    fakeBrowser({ subscription: true })
    const { push } = await load()
    expect(await push.currentPushEndpoint()).toBe(ENDPOINT)
  })

  it('liefert null ohne Abo und in Browsern ohne Push', async () => {
    fakeBrowser()
    const withoutSubscription = await load()
    expect(await withoutSubscription.push.currentPushEndpoint()).toBeNull()

    vi.unstubAllGlobals()
    const withoutPush = await load()
    expect(await withoutPush.push.currentPushEndpoint()).toBeNull()
  })
})

describe('reportPushState: Wechsel des Serverschlüssels', () => {
  it('stellt ein Abo mit einem anderen Serverschlüssel nicht wieder her, sondern meldet es im Browser ab', async () => {
    const { subscription } = fakeBrowser({ subscription: true, keyFill: 2 })
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    const { push, post, put } = await load()
    post.mockResolvedValue({ known: false, publicKey: SERVER_KEY })

    expect(await push.reportPushState(USER_A)).toBe('absent')

    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1)
    expect(put).not.toHaveBeenCalled()
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('lässt ein Abo mit einem anderen Serverschlüssel auch auf dem Server löschen, wenn er es noch kennt', async () => {
    const { subscription } = fakeBrowser({ subscription: true, keyFill: 2 })
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    const { push, post } = await load()
    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })

    expect(await push.reportPushState(USER_A)).toBe('absent')

    expect(post).toHaveBeenCalledWith('/push/unsubscribe', { endpoint: ENDPOINT })
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('arbeitet ohne publicKey in der Antwort ohne Schlüsselvergleich (Server auf älterem Stand)', async () => {
    const { subscription } = fakeBrowser({ subscription: true, keyFill: 2 })
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    const { push, post, put } = await load()
    post.mockResolvedValue({ known: false })
    put.mockResolvedValue(undefined)

    expect(await push.reportPushState(USER_A)).toBe('known')

    expect(subscription.unsubscribe).not.toHaveBeenCalled()
    expect(put).toHaveBeenCalledTimes(1)
  })

  it('trägt nichts ein und meldet nichts ab, wenn Push auf dem Server nicht eingerichtet ist', async () => {
    const { subscription } = fakeBrowser({ subscription: true })
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    const { push, post, put } = await load()
    post.mockResolvedValue({ known: false, publicKey: null })

    expect(await push.reportPushState(USER_A)).toBe('absent')

    expect(subscription.unsubscribe).not.toHaveBeenCalled()
    expect(put).not.toHaveBeenCalled()
  })
})

describe('usePush: Prüfung im Profil', () => {
  it('zeigt nach einem Wechsel des Serverschlüssels „aus“ und meldet das dem Server, statt die gemerkte Meldung vom App-Start zu übernehmen', async () => {
    const { subscription } = fakeBrowser({ subscription: true, keyFill: 2 })
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    const { push, get, post } = await load()
    get.mockResolvedValue({ publicKey: SERVER_KEY })
    // Meldung vom App-Start: Der Server kennt das Abo mit dem alten Schlüssel noch.
    post.mockResolvedValueOnce({ known: true })
    await push.reportPushState(USER_A)
    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })

    const { result } = renderHook(() => push.usePush(USER_A), { wrapper: hookWrapper() })

    await waitFor(() => expect(result.current.state).toBe('inactive'))
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenLastCalledWith('/push/unsubscribe', { endpoint: ENDPOINT })
  })

  it('behält ein Abo mit dem neuen Serverschlüssel, wenn nur dieser Tab noch den alten gemerkt hat', async () => {
    // Ein anderer Tab hat Push nach dem Schlüsselwechsel neu eingeschaltet.
    const { subscription } = fakeBrowser({ subscription: true })
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    const { push, get, post } = await load()
    get.mockResolvedValueOnce({ publicKey: base64url(keyBytes(2)) }).mockResolvedValue({ publicKey: SERVER_KEY })
    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })

    const { result } = renderHook(() => push.usePush(USER_A), { wrapper: hookWrapper() })

    await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(result.current.state).toBe('active'))
    expect(subscription.unsubscribe).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalledWith('/push/unsubscribe', expect.anything())
  })

  it('zeigt „eingeschaltet“, wenn der Server das Abo mit dem aktuellen Schlüssel kennt', async () => {
    const { subscription } = fakeBrowser({ subscription: true })
    const { push, get, post } = await load()
    get.mockResolvedValue({ publicKey: SERVER_KEY })
    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })

    const { result } = renderHook(() => push.usePush(USER_A), { wrapper: hookWrapper() })

    await waitFor(() => expect(result.current.state).toBe('active'))
    expect(subscription.unsubscribe).not.toHaveBeenCalled()
  })

  it('lädt den gemerkten Serverschlüssel neu, wenn der Server in seiner Antwort einen anderen nennt, und abonniert mit dem neuen', async () => {
    const { pushManager } = fakeBrowser({ subscription: true, keyFill: 2 })
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    const { push, get, post, put } = await load()
    // Der alte Schlüssel steht noch im Zwischenspeicher, das Abo passt zu ihm.
    get.mockResolvedValueOnce({ publicKey: base64url(keyBytes(2)) }).mockResolvedValue({ publicKey: SERVER_KEY })
    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })
    put.mockResolvedValue(undefined)
    const { result } = renderHook(() => push.usePush(USER_A), { wrapper: hookWrapper() })
    await waitFor(() => expect(result.current.state).toBe('inactive'))
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))

    act(() => result.current.enable())

    await waitFor(() => expect(result.current.state).toBe('active'))
    expect(pushManager.subscribe).toHaveBeenCalledWith(expect.objectContaining({ applicationServerKey: keyBytes(1) }))
    expect(get).toHaveBeenCalledTimes(2)
  })
})

describe('reportPushState: gescheiterte Meldung', () => {
  it('liefert „nicht geprüft“ statt „kein Abo“, wenn der Server nicht erreichbar ist, und meldet beim nächsten Anlass neu', async () => {
    fakeBrowser({ subscription: true })
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    const { push, post } = await load()
    post.mockRejectedValueOnce(new Error('kein Netz'))

    expect(await push.reportPushState(USER_A)).toBe('unverified')

    // Ohne force: Eine gemerkte Meldung käme hier ohne neue Anfrage zurück.
    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })
    expect(await push.reportPushState(USER_A)).toBe('known')
    expect(post).toHaveBeenCalledTimes(2)
  })

  it('merkt sich eine beantwortete Meldung und fragt innerhalb der Drosselzeit nicht erneut', async () => {
    fakeBrowser({ subscription: true })
    const { push, post } = await load()
    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })

    expect(await push.reportPushState(USER_A)).toBe('known')
    expect(await push.reportPushState(USER_A)).toBe('known')
    expect(post).toHaveBeenCalledTimes(1)

    expect(await push.reportPushState(USER_A, { force: true })).toBe('known')
    expect(post).toHaveBeenCalledTimes(2)
  })

  it('liefert „nicht geprüft“, solange der Service Worker der gebauten App nicht bereit ist', async () => {
    vi.useFakeTimers()
    vi.stubEnv('PROD', true)
    fakeBrowser({ subscription: true })
    const { push, post } = await load()

    const report = push.reportPushState(USER_A)
    await vi.advanceTimersByTimeAsync(4000)

    expect(await report).toBe('unverified')
    expect(post).not.toHaveBeenCalled()
  })

  it.each([
    [400, 'push_endpoint_not_allowed'],
    [409, 'push_endpoint_gone'],
  ])(
    'meldet das Abo im Browser ab, wenn der Server das Wiedereintragen endgültig ablehnt (%i %s)',
    async (status, code) => {
      const { subscription } = fakeBrowser({ subscription: true })
      localStorage.setItem(PUSH_USER_KEY, USER_A)
      const { push, post, put, ApiRequestError } = await load()
      post.mockResolvedValue({ known: false, publicKey: SERVER_KEY })
      put.mockRejectedValue(new ApiRequestError(status, code))

      expect(await push.reportPushState(USER_A)).toBe('absent')
      expect(subscription.unsubscribe).toHaveBeenCalledTimes(1)
      expect(localStorage.getItem(PUSH_USER_KEY)).toBeNull()

      // Der nächste Anlass versucht es nicht noch einmal, auch wenn er den Server neu fragt.
      expect(await push.reportPushState(USER_A, { force: true })).toBe('absent')
      expect(put).toHaveBeenCalledTimes(1)
    },
  )

  it.each([0, 401, 429, 500])(
    'behält das Abo, wenn das Wiedereintragen aus einem anderen Grund scheitert (%i)',
    async (status) => {
      const { subscription } = fakeBrowser({ subscription: true })
      localStorage.setItem(PUSH_USER_KEY, USER_A)
      const { push, post, put, ApiRequestError } = await load()
      post.mockResolvedValue({ known: false, publicKey: SERVER_KEY })
      put.mockRejectedValue(new ApiRequestError(status, 'unknown'))

      expect(await push.reportPushState(USER_A)).toBe('unverified')
      expect(subscription.unsubscribe).not.toHaveBeenCalled()
      expect(localStorage.getItem(PUSH_USER_KEY)).toBe(USER_A)
    },
  )
})

describe('usePushStateReport', () => {
  const STATE_REPORT = ['/push/state', expect.objectContaining({ endpoint: ENDPOINT })]

  it('meldet beim Start und beim Wechsel in den Vordergrund, sobald die Drosselzeit um ist', async () => {
    vi.useFakeTimers()
    fakeBrowser({ subscription: true })
    const { push, post } = await load()
    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })

    renderHook(() => push.usePushStateReport(USER_A))
    await vi.advanceTimersByTimeAsync(0)
    expect(post.mock.calls).toEqual([STATE_REPORT])

    await vi.advanceTimersByTimeAsync(4 * 60_000)
    toForeground()
    await vi.advanceTimersByTimeAsync(0)
    expect(post).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(2 * 60_000)
    toForeground()
    await vi.advanceTimersByTimeAsync(0)
    expect(post.mock.calls).toEqual([STATE_REPORT, STATE_REPORT])
  })

  it('meldet nach einer erneuten Anmeldung sofort neu, weil der Server das Abo mit der Sitzung gelöscht haben kann', async () => {
    const { subscription } = fakeBrowser({ subscription: true })
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    const { push, post, put } = await load()
    post.mockResolvedValueOnce({ known: true, publicKey: SERVER_KEY })
    const { rerender } = renderHook((userId: string | undefined) => push.usePushStateReport(userId), {
      initialProps: USER_A as string | undefined,
    })
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))

    // Die Sitzung endet auf dem Server, dieselbe Person meldet sich ohne Neuladen der App wieder an.
    post.mockResolvedValue({ known: false, publicKey: SERVER_KEY })
    put.mockResolvedValue(undefined)
    rerender(undefined)
    rerender(USER_A)

    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    expect(post).toHaveBeenCalledTimes(2)
    expect(subscription.unsubscribe).not.toHaveBeenCalled()
  })
})

describe('usePush: Service Worker nicht bereit', () => {
  it('zeigt in der gebauten App „nicht prüfbar“ statt „nicht unterstützt“ und prüft neu, sobald er bereit ist', async () => {
    vi.useFakeTimers()
    vi.stubEnv('PROD', true)
    const { swReady } = fakeBrowser()
    const { push, get } = await load()
    get.mockResolvedValue({ publicKey: SERVER_KEY })
    const { result } = renderHook(() => push.usePush(USER_A), { wrapper: hookWrapper() })

    await act(() => vi.advanceTimersByTimeAsync(3900))
    expect(result.current.state).toBe('checking')
    await act(() => vi.advanceTimersByTimeAsync(200))
    expect(result.current.state).toBe('unknown')

    // Ohne weiteren Anlass, also ohne Wechsel in den Vordergrund und ohne Knopfdruck.
    await act(async () => {
      swReady()
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(result.current.state).toBe('inactive')
  })

  it('meldet im Entwicklungsmodus, dass es hier kein Push gibt, weil dort kein Service Worker läuft', async () => {
    fakeBrowser()
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistration: async () => undefined },
    })
    const { push, get } = await load()
    get.mockResolvedValue({ publicKey: SERVER_KEY })

    const { result } = renderHook(() => push.usePush(USER_A), { wrapper: hookWrapper() })

    await waitFor(() => expect(result.current.state).toBe('unsupported'))
  })
})

describe('usePush: Einschalten', () => {
  /** Profil mit ausgeschaltetem Push */
  async function openProfile() {
    const browser = fakeBrowser()
    const loaded = await load()
    loaded.get.mockResolvedValue({ publicKey: SERVER_KEY })
    loaded.post.mockResolvedValue({ known: false, publicKey: SERVER_KEY })
    const open = () => renderHook(() => loaded.push.usePush(USER_A), { wrapper: hookWrapper() })
    const profile = open()
    await waitFor(() => expect(profile.result.current.state).toBe('inactive'))
    return { ...browser, ...loaded, ...profile, open }
  }

  it('abonniert mit dem Serverschlüssel und nur für sichtbare Mitteilungen', async () => {
    const { pushManager, put, result } = await openProfile()
    put.mockResolvedValue(undefined)

    act(() => result.current.enable())

    // Ohne vorheriges Warten, sonst verfällt auf iOS die Nutzeraktion.
    expect(pushManager.subscribe).toHaveBeenCalledTimes(1)
    expect(pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: keyBytes(1) })
    await waitFor(() => expect(result.current.state).toBe('active'))
  })

  it('zeigt Push beim nächsten Öffnen des Profils als eingeschaltet, nicht den Stand von vorher', async () => {
    const { post, put, result, unmount, open } = await openProfile()
    put.mockResolvedValue(undefined)
    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })
    act(() => result.current.enable())
    await waitFor(() => expect(result.current.state).toBe('active'))
    unmount()

    const again = open()

    await waitFor(() => expect(again.result.current.state).not.toBe('checking'))
    expect(again.result.current.state).toBe('active')
  })

  it('meldet das neue Abo nicht ab, wenn während des Eintragens eine Statusmeldung läuft (z. B. in einem zweiten Tab)', async () => {
    const { push, put, result, subscription } = await openProfile()
    const answer = pending<undefined>()
    put.mockReturnValueOnce(answer.promise).mockResolvedValue(undefined)
    act(() => result.current.enable())
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))

    await push.reportPushState(USER_A, { force: true })
    answer.resolve(undefined)

    await waitFor(() => expect(result.current.state).toBe('active'))
    expect(subscription.unsubscribe).not.toHaveBeenCalled()
    expect(localStorage.getItem(PUSH_USER_KEY)).toBe(USER_A)
  })

  it('behält das Abo, wenn nur die Antwort des Servers verloren geht, und zeigt es nach der nächsten Prüfung an', async () => {
    const { post, put, result, subscription, ApiRequestError } = await openProfile()
    const lost = new ApiRequestError(0, 'network')
    put.mockRejectedValue(lost)
    act(() => result.current.enable())
    await waitFor(() => expect(result.current.error).toBe(lost))
    expect(result.current.state).toBe('inactive')
    expect(localStorage.getItem(PUSH_USER_KEY)).toBe(USER_A)

    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })
    toForeground()

    await waitFor(() => expect(result.current.state).toBe('active'))
    expect(result.current.error).toBeNull()
    expect(subscription.unsubscribe).not.toHaveBeenCalled()
  })

  it.each([
    [400, 'push_endpoint_not_allowed'],
    [409, 'push_not_configured'],
  ])('nimmt das Einschalten zurück, wenn der Server das Abo endgültig ablehnt (%i)', async (status, code) => {
    const { put, result, subscription, ApiRequestError } = await openProfile()
    const rejected = new ApiRequestError(status, code)
    put.mockRejectedValue(rejected)

    act(() => result.current.enable())

    await waitFor(() => expect(result.current.error).toBe(rejected))
    expect(result.current.state).toBe('inactive')
    expect(result.current.busy).toBe(false)
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(PUSH_USER_KEY)).toBeNull()
  })

  it.each([401, 429, 500])(
    'behält das Abo, wenn der Server das Eintragen nicht endgültig ablehnt (%i)',
    async (status) => {
      const { put, result, subscription, ApiRequestError } = await openProfile()
      const failed = new ApiRequestError(status, 'unknown')
      put.mockRejectedValue(failed)

      act(() => result.current.enable())

      await waitFor(() => expect(result.current.error).toBe(failed))
      expect(subscription.unsubscribe).not.toHaveBeenCalled()
      expect(localStorage.getItem(PUSH_USER_KEY)).toBe(USER_A)
    },
  )

  it('lädt danach das Konto neu, aber nicht die Abfragen darunter: Die Zahl der Geräte hat sich geändert', async () => {
    const { get, put, push } = await openProfile()
    cleanup()
    put.mockResolvedValue(undefined)
    const loadMe = vi.fn(async () => ({ pushDeviceCount: 1 }))
    const loadShifts = vi.fn(async () => [])
    const { result } = renderHook(
      () => {
        useQuery({ queryKey: ['me'], queryFn: loadMe, staleTime: Number.POSITIVE_INFINITY })
        useQuery({ queryKey: ['me', 'shifts'], queryFn: loadShifts, staleTime: Number.POSITIVE_INFINITY })
        return push.usePush(USER_A)
      },
      { wrapper: hookWrapper() },
    )
    await waitFor(() => expect(result.current.state).toBe('inactive'))
    // Auch die Prüfung beim Öffnen lädt das Konto neu. Erst zählen, wenn das vorbei ist.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(get).toHaveBeenCalled()
    loadMe.mockClear()
    loadShifts.mockClear()

    act(() => result.current.enable())
    await waitFor(() => expect(result.current.state).toBe('active'))
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))

    expect(loadMe).toHaveBeenCalledTimes(1)
    expect(loadShifts).not.toHaveBeenCalled()
  })

  it('lässt die Fehlermeldung stehen, wenn eine spätere Prüfung Push weiter als ausgeschaltet zeigt', async () => {
    const { pushManager, result } = await openProfile()
    const failed = new DOMException('Push-Dienst nicht erreichbar', 'AbortError')
    pushManager.subscribe.mockRejectedValueOnce(failed)
    act(() => result.current.enable())
    await waitFor(() => expect(result.current.error).toBe(failed))
    const checks = pushManager.getSubscription.mock.calls.length

    toForeground()
    await waitFor(() => expect(pushManager.getSubscription.mock.calls.length).toBeGreaterThan(checks))
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))

    expect(result.current).toMatchObject({ state: 'inactive', error: failed })
  })

  it('unterscheidet abgelehnte Abfrage, blockierte Mitteilungen und andere Fehler des Browsers', async () => {
    const { pushManager, put, result, setPermission } = await openProfile()

    pushManager.subscribe.mockRejectedValueOnce(new DOMException('abgelehnt', 'NotAllowedError'))
    act(() => result.current.enable())
    await waitFor(() => expect(result.current.notAllowed).toBe(true))
    expect(result.current).toMatchObject({ state: 'inactive', error: null, busy: false })

    const failed = new DOMException('Push-Dienst nicht erreichbar', 'AbortError')
    pushManager.subscribe.mockRejectedValueOnce(failed)
    act(() => result.current.enable())
    await waitFor(() => expect(result.current.error).toBe(failed))
    expect(result.current).toMatchObject({ state: 'inactive', notAllowed: false, busy: false })

    pushManager.subscribe.mockImplementationOnce(async () => {
      setPermission('denied')
      throw new DOMException('blockiert', 'NotAllowedError')
    })
    act(() => result.current.enable())
    await waitFor(() => expect(result.current.state).toBe('denied'))
    expect(result.current).toMatchObject({ error: null, notAllowed: false })
    expect(put).not.toHaveBeenCalled()
  })

  it('prüft nicht, solange das Einschalten läuft', async () => {
    const { pushManager, put, result } = await openProfile()
    const answer = pending<undefined>()
    put.mockReturnValue(answer.promise)
    act(() => result.current.enable())
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    const checks = pushManager.getSubscription.mock.calls.length

    toForeground()
    answer.resolve(undefined)

    await waitFor(() => expect(result.current.state).toBe('active'))
    expect(pushManager.getSubscription).toHaveBeenCalledTimes(checks)
  })

  it('lässt „eingeschaltet“ stehen, wenn danach eine vorher begonnene Prüfung endet', async () => {
    localStorage.setItem(INSTALLATION_KEY, STORED_INSTALLATION)
    const { post, put, result } = await openProfile()
    put.mockResolvedValue(undefined)
    // Nach der Drosselzeit fragt die Prüfung den Server neu. Seine Antwort steht noch aus, wenn jemand Push einschaltet.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000)
    const answer = pending<{ known: boolean; publicKey: string }>()
    post.mockReturnValue(answer.promise)
    toForeground()
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
    act(() => result.current.enable())
    await waitFor(() => expect(result.current.state).toBe('active'))

    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })
    await act(async () => {
      answer.resolve({ known: false, publicKey: SERVER_KEY })
      await new Promise((resolve) => setTimeout(resolve, 20))
    })

    expect(result.current.state).toBe('active')
    // Die Meldung „kein Abo“ kann nach dem Einschalten beim Server angekommen sein und das neue Abo gelöscht haben.
    // Deshalb meldet die Prüfung noch einmal, jetzt mit dem Abo.
    expect(post).toHaveBeenCalledTimes(3)
    expect(post).toHaveBeenLastCalledWith('/push/state', expect.objectContaining({ endpoint: ENDPOINT }))
  })
})

describe('usePush: Fehler im Browser und auf dem Server', () => {
  it.each([1, 2, 3])('prüft neu, wenn der Browser die %i. Frage nach dem Abo ablehnt', async (nth) => {
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    const { pushManager } = fakeBrowser({ subscription: true })
    const { push, get, post } = await load()
    get.mockResolvedValue({ publicKey: SERVER_KEY })
    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })
    const answer = pushManager.getSubscription.getMockImplementation()
    let asked = 0
    pushManager.getSubscription.mockImplementation(async () => {
      if (++asked === nth) throw new DOMException('abgebrochen', 'AbortError')
      return (await answer?.()) ?? null
    })
    const { result } = renderHook(() => push.usePush(USER_A), { wrapper: hookWrapper() })
    await waitFor(() => expect(result.current.state).toBe('unknown'))

    toForeground()
    await waitFor(() => expect(result.current.state).toBe('active'))
  })

  it('lädt das Konto neu, wenn die Sitzung beim Einschalten schon beendet ist', async () => {
    fakeBrowser()
    const { push, get, post, put, ApiRequestError } = await load()
    get.mockResolvedValue({ publicKey: SERVER_KEY })
    post.mockResolvedValue({ known: false, publicKey: SERVER_KEY })
    put.mockRejectedValue(new ApiRequestError(401, 'unauthorized'))
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: qc }, children)
    const { result } = renderHook(() => push.usePush(USER_A), { wrapper })
    await waitFor(() => expect(result.current.state).toBe('inactive'))
    const reload = vi.spyOn(qc, 'invalidateQueries')

    act(() => result.current.enable())

    await waitFor(() => expect(result.current.error).toMatchObject({ code: 'unauthorized' }))
    expect(reload).toHaveBeenCalledWith({ queryKey: ['me'], exact: true })
  })
})

describe('usePush: Einschalten während einer Prüfung ohne Netz', () => {
  it('lässt „eingeschaltet“ stehen, wenn die vorher begonnene Meldung danach scheitert', async () => {
    localStorage.setItem(INSTALLATION_KEY, STORED_INSTALLATION)
    fakeBrowser()
    const { push, get, post, put, ApiRequestError } = await load()
    get.mockResolvedValue({ publicKey: SERVER_KEY })
    post.mockResolvedValue({ known: false, publicKey: SERVER_KEY })
    put.mockResolvedValue(undefined)
    const { result } = renderHook(() => push.usePush(USER_A), { wrapper: hookWrapper() })
    await waitFor(() => expect(result.current.state).toBe('inactive'))
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000)
    let fail: (err: unknown) => void = () => undefined
    post.mockReturnValue(
      new Promise((_resolve, reject) => {
        fail = reject
      }),
    )
    toForeground()
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
    act(() => result.current.enable())
    await waitFor(() => expect(result.current.state).toBe('active'))

    await act(async () => {
      fail(new ApiRequestError(0, 'network'))
      await new Promise((resolve) => setTimeout(resolve, 20))
    })

    expect(result.current.state).toBe('active')
  })
})

describe('usePush: Ausschalten', () => {
  it('lässt den Server das Abo löschen, meldet es im Browser ab und zeigt „aus“', async () => {
    const { subscription } = fakeBrowser({ subscription: true })
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    const { push, get, post } = await load()
    get.mockResolvedValue({ publicKey: SERVER_KEY })
    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })
    const { result } = renderHook(() => push.usePush(USER_A), { wrapper: hookWrapper() })
    await waitFor(() => expect(result.current.state).toBe('active'))

    act(() => result.current.disable())

    await waitFor(() => expect(result.current.state).toBe('inactive'))
    expect(post).toHaveBeenCalledWith('/push/unsubscribe', { endpoint: ENDPOINT })
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(PUSH_USER_KEY)).toBeNull()
    await waitFor(() => expect(result.current.busy).toBe(false))
  })
})

describe('usePush: Erlaubnis in den Einstellungen geändert', () => {
  /** Profil mit eingeschaltetem Push */
  async function openProfile() {
    const browser = fakeBrowser({ subscription: true })
    localStorage.setItem(INSTALLATION_KEY, STORED_INSTALLATION)
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    const loaded = await load()
    loaded.get.mockResolvedValue({ publicKey: SERVER_KEY })
    loaded.post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })
    const { result } = renderHook(() => loaded.push.usePush(USER_A), { wrapper: hookWrapper() })
    await waitFor(() => expect(result.current.state).toBe('active'))
    loaded.post.mockResolvedValue({ known: false, publicKey: SERVER_KEY })
    return { ...browser, ...loaded, result }
  }

  it('zeigt nach der Rückkehr zur App „blockiert“, meldet das dem Server und zeigt nach dem Wiedererlauben „aus“', async () => {
    const { post, result, setPermission } = await openProfile()

    setPermission('denied')
    toForeground()
    await waitFor(() => expect(result.current.state).toBe('denied'))
    expect(post).toHaveBeenLastCalledWith('/push/state', {
      installationId: STORED_INSTALLATION,
      endpoint: null,
      permission: 'denied',
    })

    setPermission('granted')
    toForeground()
    await waitFor(() => expect(result.current.state).toBe('inactive'))
  })

  it('zeigt „aus“, wenn die Mitteilungen aus- und wieder eingeschaltet wurden, bevor die App nach vorn kommt', async () => {
    const { post, result, setPermission } = await openProfile()
    const reports = post.mock.calls.length

    // Der Browser hat das Abo dabei verworfen, die Erlaubnis ist dieselbe wie bei der letzten Meldung.
    setPermission('denied')
    setPermission('granted')
    toForeground()

    await waitFor(() => expect(result.current.state).toBe('inactive'))
    expect(post).toHaveBeenCalledTimes(reports + 1)
    expect(post).toHaveBeenLastCalledWith('/push/state', expect.objectContaining({ endpoint: null }))
  })

  it('zeigt „aus“, wenn die Erlaubnis zurückgesetzt wurde, statt die gemerkte Meldung zu übernehmen', async () => {
    const { result, setPermission } = await openProfile()

    setPermission('default')
    toForeground()

    await waitFor(() => expect(result.current.state).toBe('inactive'))
  })
})

describe('usePush: in einem anderen Tab eingeschaltet', () => {
  it('zeigt „eingeschaltet“, statt die gemerkte Meldung „kein Abo“ zu übernehmen', async () => {
    const { pushManager } = fakeBrowser()
    localStorage.setItem(INSTALLATION_KEY, STORED_INSTALLATION)
    const { push, get, post } = await load()
    get.mockResolvedValue({ publicKey: SERVER_KEY })
    post.mockResolvedValue({ known: false, publicKey: SERVER_KEY })
    const { result } = renderHook(() => push.usePush(USER_A), { wrapper: hookWrapper() })
    await waitFor(() => expect(result.current.state).toBe('inactive'))

    // Der andere Tab teilt sich Abo und Speicher mit diesem.
    await pushManager.subscribe({ userVisibleOnly: true })
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })
    toForeground()

    await waitFor(() => expect(result.current.state).toBe('active'))
    expect(post).toHaveBeenLastCalledWith('/push/state', expect.objectContaining({ endpoint: ENDPOINT }))
  })
})

describe('usePush: Zahl der Geräte im Konto', () => {
  it.each([
    ['Abo mit altem Serverschlüssel', { subscription: true, keyFill: 2 }, 'inactive'],
    ['blockierte Mitteilungen', { permission: 'denied' }, 'denied'],
  ] as const)(
    'lädt nach der Meldung das Konto neu, aber nicht die Abfragen darunter und nicht immer wieder: %s',
    async (_name, browser, state) => {
      fakeBrowser(browser)
      localStorage.setItem(INSTALLATION_KEY, STORED_INSTALLATION)
      const { push, get, post } = await load()
      get.mockResolvedValue({ publicKey: SERVER_KEY })
      const answer = pending<{ known: boolean; publicKey: string }>()
      post.mockReturnValue(answer.promise)
      const loadMe = vi.fn(async () => ({ id: USER_A }))
      const loadShifts = vi.fn(async () => [])
      const { result } = renderHook(
        () => {
          const me = useQuery({ queryKey: ['me'], queryFn: loadMe, staleTime: 60_000 })
          useQuery({ queryKey: ['me', 'shifts'], queryFn: loadShifts, staleTime: 60_000 })
          push.usePushStateReport(me.data?.id)
          return push.usePush(USER_A)
        },
        { wrapper: hookWrapper() },
      )
      await waitFor(() => expect(post).toHaveBeenCalled())
      expect(loadMe).toHaveBeenCalledTimes(1)

      // Erst mit der Antwort steht fest, dass der Server das Abo gelöscht hat.
      answer.resolve({ known: false, publicKey: SERVER_KEY })

      await waitFor(() => expect(loadMe).toHaveBeenCalledTimes(2))
      expect(result.current.state).toBe(state)
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
      expect(loadMe).toHaveBeenCalledTimes(2)
      expect(loadShifts).toHaveBeenCalledTimes(1)
    },
  )
})

describe('usePush: Status nicht prüfbar', () => {
  it('zeigt bei gescheiterter Meldung „nicht prüfbar“ statt „aus“ und prüft neu, sobald das Gerät wieder online ist', async () => {
    fakeBrowser({ subscription: true })
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    const { push, get, post } = await load()
    get.mockResolvedValue({ publicKey: SERVER_KEY })
    post.mockRejectedValue(new Error('kein Netz'))

    const { result } = renderHook(() => push.usePush(USER_A), { wrapper: hookWrapper() })
    await waitFor(() => expect(result.current.state).toBe('unknown'))

    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })
    window.dispatchEvent(new Event('online'))
    await waitFor(() => expect(result.current.state).toBe('active'))
  })

  it('prüft auf Wunsch erneut (Knopf „Erneut versuchen“)', async () => {
    fakeBrowser()
    localStorage.setItem(INSTALLATION_KEY, STORED_INSTALLATION)
    const { push, get, post } = await load()
    get.mockResolvedValue({ publicKey: SERVER_KEY })
    post.mockRejectedValue(new Error('kein Netz'))

    const { result } = renderHook(() => push.usePush(USER_A), { wrapper: hookWrapper() })
    await waitFor(() => expect(result.current.state).toBe('unknown'))

    post.mockResolvedValue({ known: false, publicKey: SERVER_KEY })
    act(() => result.current.retry())
    await waitFor(() => expect(result.current.state).toBe('inactive'))
  })
})

describe('otherPushDevices', () => {
  it('zieht das eigene Gerät ab, wenn Push hier eingeschaltet ist', async () => {
    const { push } = await load()
    expect(push.otherPushDevices('active', 3)).toBe(2)
    expect(push.otherPushDevices('active', 1)).toBe(0)
    expect(push.otherPushDevices('inactive', 1)).toBe(1)
    expect(push.otherPushDevices('needs-install', 2)).toBe(2)
  })

  it('nennt keine Zahl, solange der Status dieses Geräts nicht feststeht', async () => {
    const { push } = await load()
    expect(push.otherPushDevices('unknown', 1)).toBeNull()
    expect(push.otherPushDevices('checking', 1)).toBeNull()
  })
})

describe('Gerätekennung', () => {
  it('entsteht nicht und wird nicht gemeldet, solange Push auf dem Gerät nie eingeschaltet war', async () => {
    fakeBrowser()
    const { push, post } = await load()

    expect(await push.reportPushState(USER_A)).toBe('absent')

    expect(post).not.toHaveBeenCalled()
    expect(localStorage.getItem(INSTALLATION_KEY)).toBeNull()
  })

  it('wird ohne Abo weiter gemeldet, wenn sie gespeichert ist, damit der Server das frühere Abo aufräumt', async () => {
    fakeBrowser()
    localStorage.setItem(INSTALLATION_KEY, STORED_INSTALLATION)
    const { push, post } = await load()
    post.mockResolvedValue({ known: false, publicKey: SERVER_KEY })

    expect(await push.reportPushState(USER_A)).toBe('absent')

    expect(post).toHaveBeenCalledWith('/push/state', {
      installationId: STORED_INSTALLATION,
      endpoint: null,
      permission: 'granted',
    })
  })

  it('entsteht bei der Statusmeldung, wenn der Browser schon ein Abo hat', async () => {
    fakeBrowser({ subscription: true })
    const { push, post } = await load()
    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })

    await push.reportPushState(USER_A)

    const stored = localStorage.getItem(INSTALLATION_KEY)
    expect(stored).toMatch(UUID)
    expect(post).toHaveBeenCalledWith('/push/state', expect.objectContaining({ installationId: stored }))
  })

  it('gilt nicht weiter, wenn ein anderer Tab sie beim Abmelden entfernt hat', async () => {
    fakeBrowser({ subscription: true })
    const { push, post } = await load()
    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })
    await push.reportPushState(USER_A)
    const before = localStorage.getItem(INSTALLATION_KEY)

    localStorage.removeItem(INSTALLATION_KEY)
    await push.reportPushState(USER_B, { force: true })

    const after = localStorage.getItem(INSTALLATION_KEY)
    expect(after).toMatch(UUID)
    expect(after).not.toBe(before)
    expect(post).toHaveBeenLastCalledWith('/push/state', expect.objectContaining({ installationId: after }))
  })

  it('bleibt ohne Speicher im Browser bis zum Schließen der App dieselbe', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Speicher nicht verfügbar', 'QuotaExceededError')
    })
    fakeBrowser({ subscription: true })
    const { push, post } = await load()
    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })
    await push.reportPushState(USER_A)
    await push.reportPushState(USER_A, { force: true })
    const ids = post.mock.calls.map(([, body]) => (body as { installationId: string }).installationId)
    expect(ids).toHaveLength(2)
    expect(ids[0]).toMatch(UUID)
    expect(ids[1]).toBe(ids[0])
  })

  it('entsteht beim Einschalten von Push im Profil', async () => {
    const { subscription } = fakeBrowser()
    const { push, get, post, put } = await load()
    get.mockResolvedValue({ publicKey: SERVER_KEY })
    put.mockResolvedValue(undefined)
    const { result } = renderHook(() => push.usePush(USER_A), { wrapper: hookWrapper() })
    await waitFor(() => expect(result.current.state).toBe('inactive'))
    expect(post).not.toHaveBeenCalled()
    expect(localStorage.getItem(INSTALLATION_KEY)).toBeNull()

    act(() => result.current.enable())
    await waitFor(() => expect(result.current.state).toBe('active'))

    const stored = localStorage.getItem(INSTALLATION_KEY)
    expect(stored).toMatch(UUID)
    expect(put).toHaveBeenCalledWith('/push/subscription', {
      subscription: subscription.toJSON(),
      installationId: stored,
    })
    expect(localStorage.getItem(PUSH_USER_KEY)).toBe(USER_A)
  })
})

describe('disablePushOnDevice', () => {
  it('entfernt nach Abmelden oder Kontolöschung das Abo im Browser, die Zuordnung zum Konto und die Gerätekennung', async () => {
    const { subscription } = fakeBrowser({ subscription: true })
    localStorage.setItem(INSTALLATION_KEY, STORED_INSTALLATION)
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    const { push, post } = await load()

    await push.disablePushOnDevice({ tellServer: false, forgetDevice: true })

    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(PUSH_USER_KEY)).toBeNull()
    expect(localStorage.getItem(INSTALLATION_KEY)).toBeNull()
    expect(post).not.toHaveBeenCalled()
  })

  it('meldet das Ausschalten im Profil dem Server und behält die Gerätekennung', async () => {
    const { subscription } = fakeBrowser({ subscription: true })
    localStorage.setItem(INSTALLATION_KEY, STORED_INSTALLATION)
    localStorage.setItem(PUSH_USER_KEY, USER_A)
    const { push, post } = await load()
    post.mockResolvedValue(undefined)

    await push.disablePushOnDevice({ tellServer: true })

    expect(post).toHaveBeenCalledWith('/push/unsubscribe', { endpoint: ENDPOINT })
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(PUSH_USER_KEY)).toBeNull()
    expect(localStorage.getItem(INSTALLATION_KEY)).toBe(STORED_INSTALLATION)
  })

  it('vergisst auch eine Kennung, die nur im Arbeitsspeicher liegt, weil der Browser nichts speichern lässt', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Speicher nicht verfügbar', 'QuotaExceededError')
    })
    fakeBrowser({ subscription: true })
    const { push, post } = await load()
    post.mockResolvedValue({ known: true, publicKey: SERVER_KEY })
    await push.reportPushState(USER_A)
    expect(post).toHaveBeenCalledTimes(1)

    await push.disablePushOnDevice({ tellServer: false, forgetDevice: true })

    // Ohne Abo und ohne Kennung meldet die App nichts mehr.
    expect(await push.reportPushState(USER_A, { force: true })).toBe('absent')
    expect(post).toHaveBeenCalledTimes(1)
  })
})
