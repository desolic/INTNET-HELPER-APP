// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../api/client', () => ({ get: vi.fn(), post: vi.fn(), put: vi.fn() }))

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
    subscribe: vi.fn(async () => {
      current = subscription
      return subscription
    }),
  }
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: async () => ({ pushManager }) },
  })
  vi.stubGlobal('PushManager', class {})
  vi.stubGlobal('Notification', { permission: options.permission ?? 'granted' })
  return { subscription, pushManager }
}

/** Lädt das Modul neu, damit kein gemerkter Stand aus einem anderen Test übrig ist. */
async function load() {
  vi.resetModules()
  const client = await import('../api/client')
  const push = await import('./push')
  return { push, get: vi.mocked(client.get), post: vi.mocked(client.post), put: vi.mocked(client.put) }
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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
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
    post.mockResolvedValue({ known: false, publicKey: SERVER_KEY })

    const { result } = renderHook(() => push.usePush(USER_A), { wrapper: hookWrapper() })

    await waitFor(() => expect(result.current.state).toBe('inactive'))
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenLastCalledWith('/push/state', expect.objectContaining({ endpoint: null }))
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
