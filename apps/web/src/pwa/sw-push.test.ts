import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerPushHandlers } from './sw-push'

const ORIGIN = 'https://app.example'
const ACK_ID = '7d3e0a35-2f61-4c55-9d2b-5d1f8b1f0f11'

/** Nutzlast, wie sie der Server an alle Push-Dienste außer Apple schickt (ohne `web_push`, ohne `mutable`). */
function payload(notification: Record<string, unknown> = {}) {
  return {
    notification: {
      title: 'Erinnerung: Hauptbar',
      body: 'Fr., 13.08. 18:00 Uhr',
      lang: 'de-DE',
      dir: 'ltr',
      navigate: `${ORIGIN}/helfer/schichten`,
      tag: 'assignment-1',
      icon: `${ORIGIN}/icons/icon-192.png`,
      data: { ack: ACK_ID, url: '/helfer/schichten' },
      ...notification,
    },
  }
}

/** Push-Abo des Browsers, `name` unterscheidet das alte vom neuen. */
function abo(name: string) {
  const endpoint = `https://push.example/abo/${name}`
  return {
    endpoint,
    options: { applicationServerKey: new Uint8Array(65).fill(4).buffer },
    toJSON: () => ({ endpoint, keys: { p256dh: `p-${name}`, auth: `a-${name}` } }),
  }
}

/** Reihenfolge von Anzeige und Empfangsbestätigung */
let order: string[] = []
const fetchMock = vi.fn<typeof fetch>()

function fakeServiceWorker() {
  const handlers = new Map<string, (event: unknown) => void>()
  const showNotification = vi.fn(async (_title: string, _options?: NotificationOptions) => {
    order.push('anzeige')
  })
  const client = {
    url: `${ORIGIN}/`,
    focus: vi.fn(async () => client),
    navigate: vi.fn(async (_url: string) => client),
  }
  const clients = { matchAll: vi.fn(async () => [client]), openWindow: vi.fn(async (_url: string) => null) }
  const pushManager = { subscribe: vi.fn(async (_options: PushSubscriptionOptionsInit) => abo('neu')) }
  const sw = {
    addEventListener: (type: string, handler: (event: unknown) => void) => handlers.set(type, handler),
    location: { origin: ORIGIN },
    registration: { showNotification, pushManager },
    clients,
  }
  registerPushHandlers(sw as unknown as ServiceWorkerGlobalScope)
  /** Löst ein Ereignis aus und liefert das Promise, auf das der Browser wartet (waitUntil). */
  const dispatch = (type: string, event: object): Promise<unknown> => {
    let done: Promise<unknown> = Promise.resolve()
    handlers.get(type)?.({
      ...event,
      waitUntil: (promise: Promise<unknown>) => {
        done = promise
      },
    })
    return done
  }
  const push = (message: unknown) => dispatch('push', { data: { json: () => message } })
  const click = (data: unknown) => dispatch('notificationclick', { notification: { data, close: vi.fn() } })
  return { showNotification, client, clients, pushManager, dispatch, push, click }
}

beforeEach(() => {
  order = []
  fetchMock.mockReset().mockImplementation(async () => {
    order.push('bestätigung')
    return new Response(null, { status: 204 })
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('push-Ereignis ohne Declarative Web Push', () => {
  it('zeigt die Mitteilung aus der Nutzlast ohne web_push an und bestätigt danach den Empfang', async () => {
    const { showNotification, push } = fakeServiceWorker()

    await push(payload())

    expect(showNotification).toHaveBeenCalledWith(
      'Erinnerung: Hauptbar',
      expect.objectContaining({
        body: 'Fr., 13.08. 18:00 Uhr',
        lang: 'de-DE',
        icon: `${ORIGIN}/icons/icon-192.png`,
        data: { url: '/helfer/schichten' },
      }),
    )
    expect(order).toEqual(['anzeige', 'bestätigung'])
    const [url, init] = fetchMock.mock.calls[0] ?? []
    expect(String(url)).toBe(`${ORIGIN}/api/push/ack`)
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', keepalive: true })
    expect(JSON.parse(String(init?.body))).toEqual({ id: ACK_ID })
  })

  it('schließt das Ereignis auch dann ohne Fehler ab, wenn die Bestätigung nicht rausgeht', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    const { showNotification, push } = fakeServiceWorker()

    await expect(push(payload())).resolves.toBeUndefined()

    expect(showNotification).toHaveBeenCalledTimes(1)
  })

  it('setzt renotify, wenn die Mitteilung ein tag trägt, damit sie eine ältere mit gleichem tag nicht still ersetzt', async () => {
    const { showNotification, push } = fakeServiceWorker()

    await push(payload({ tag: 'assignment-7' }))

    expect(showNotification.mock.calls[0]?.[1]).toMatchObject({ tag: 'assignment-7', renotify: true })
  })

  it('setzt ohne tag weder tag noch renotify (renotify ohne tag wäre ein TypeError)', async () => {
    const { showNotification, push } = fakeServiceWorker()

    await push(payload({ tag: undefined }))

    const options = showNotification.mock.calls[0]?.[1] ?? {}
    expect(options).not.toHaveProperty('tag')
    expect(options).not.toHaveProperty('renotify')
  })

  it('zeigt auch bei unlesbarer Nutzlast eine Mitteilung', async () => {
    const { showNotification, dispatch } = fakeServiceWorker()

    await dispatch('push', {
      data: {
        json: () => {
          throw new SyntaxError('kein JSON')
        },
      },
    })

    expect(showNotification).toHaveBeenCalledWith(
      'Römersee Open Air',
      expect.objectContaining({ body: 'Neue Info zu deinen Schichten', data: { url: '/helfer' } }),
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('push-Ereignis mit Declarative Web Push', () => {
  const declarative = { data: null, notification: { data: { ack: ACK_ID, url: '/helfer/schichten' } } }

  it('bestätigt den Empfang, zeigt selbst nichts an und wartet nicht länger als die Bestätigung braucht', async () => {
    vi.useFakeTimers()
    const { showNotification, dispatch } = fakeServiceWorker()

    // Wird ohne Vorstellen der Uhr fertig, weil der Server sofort antwortet.
    await dispatch('push', declarative)

    expect(showNotification).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ id: ACK_ID })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('hält die Anzeige höchstens 3 Sekunden für die Bestätigung auf und bricht den Abruf dabei nicht ab', async () => {
    vi.useFakeTimers()
    // Der Server antwortet nicht.
    fetchMock.mockImplementation(() => new Promise<Response>(() => undefined))
    const { dispatch } = fakeServiceWorker()
    let finished = false

    const done = dispatch('push', declarative).then(() => {
      finished = true
    })
    await vi.advanceTimersByTimeAsync(2999)
    expect(finished).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await done

    expect(finished).toBe(true)
    const init = fetchMock.mock.calls[0]?.[1]
    expect(init).toMatchObject({ keepalive: true })
    expect(init?.signal).toBeUndefined()
  })
})

describe('pushsubscriptionchange', () => {
  /** Meldung an den Server. Sie braucht das Sitzungs-Cookie, sonst weiß er nicht, wessen Abo sich geändert hat. */
  function expectRenewal() {
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] ?? []
    expect(String(url)).toBe(`${ORIGIN}/api/push/renew`)
    expect(init).toMatchObject({ method: 'POST', credentials: 'same-origin' })
    expect(JSON.parse(String(init?.body))).toEqual({
      oldEndpoint: 'https://push.example/abo/alt',
      subscription: { endpoint: 'https://push.example/abo/neu', keys: { p256dh: 'p-neu', auth: 'a-neu' } },
    })
  }

  it('meldet dem Server altes und neues Abo, wenn der Browser beide nennt', async () => {
    const { pushManager, dispatch } = fakeServiceWorker()

    await dispatch('pushsubscriptionchange', { oldSubscription: abo('alt'), newSubscription: abo('neu') })

    expectRenewal()
    expect(pushManager.subscribe).not.toHaveBeenCalled()
  })

  it('abonniert mit dem bisherigen Serverschlüssel neu, wenn der Browser nur das alte Abo nennt', async () => {
    const { pushManager, dispatch } = fakeServiceWorker()
    const old = abo('alt')

    await dispatch('pushsubscriptionchange', { oldSubscription: old, newSubscription: null })

    expect(pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: old.options.applicationServerKey,
    })
    expectRenewal()
  })

  it('tut nichts, wenn der Browser gar kein Abo nennt', async () => {
    const { pushManager, dispatch } = fakeServiceWorker()

    await dispatch('pushsubscriptionchange', { oldSubscription: null, newSubscription: null })

    expect(pushManager.subscribe).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('Ziel der Mitteilung', () => {
  /** Ziele, die der URL-Parser als fremde Adresse liest, auch wenn sie mit einem einzelnen „/“ beginnen. */
  const FOREIGN: [string, string][] = [
    ['vollständige Adresse', 'https://example.org/fremd'],
    ['zwei Schrägstriche', '//example.org/fremd'],
    ['Backslash', '/\\example.org/fremd'],
    ['Tab', '/\t/example.org/fremd'],
    ['Zeilenumbruch', '/\n/example.org/fremd'],
  ]

  it.each(FOREIGN)(
    'zeigt die Mitteilung mit dem Ersatzziel an, wenn die Nachricht ein fremdes Ziel nennt: %s',
    async (_name, url) => {
      const { showNotification, push } = fakeServiceWorker()

      await push(payload({ data: { ack: ACK_ID, url } }))

      expect(showNotification.mock.calls[0]?.[1]?.data).toEqual({ url: '/helfer' })
    },
  )

  it.each(FOREIGN)(
    'öffnet beim Antippen eine Seite dieser App, auch wenn die Mitteilung ein fremdes Ziel trägt: %s',
    async (_name, url) => {
      const { client, clients, click } = fakeServiceWorker()

      await click({ url })

      expect(client.navigate).toHaveBeenCalledTimes(1)
      expect(client.navigate).toHaveBeenCalledWith(`${ORIGIN}/helfer`)
      expect(clients.openWindow).not.toHaveBeenCalled()
    },
  )

  it('wechselt beim Antippen im offenen Fenster auf die Seite aus der Mitteilung', async () => {
    const { client, click } = fakeServiceWorker()

    await click({ url: '/helfer/schichten' })

    expect(client.focus).toHaveBeenCalledTimes(1)
    expect(client.navigate).toHaveBeenCalledWith(`${ORIGIN}/helfer/schichten`)
  })

  it('öffnet ein neues Fenster mit einer Seite dieser App, wenn die App nicht offen ist', async () => {
    const { clients, click } = fakeServiceWorker()
    clients.matchAll.mockResolvedValue([])

    await click({ url: '/helfer/schichten' })
    await click({ url: '/\\example.org/fremd' })

    expect(clients.openWindow.mock.calls).toEqual([[`${ORIGIN}/helfer/schichten`], [`${ORIGIN}/helfer`]])
  })
})
