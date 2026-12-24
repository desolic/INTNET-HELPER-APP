// @vitest-environment jsdom
import { QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from './client'
import { qk } from './queries'
import { createQueryClient, refetchAfterOfflineStart } from './query-client'

const UNAUTHORIZED = new ApiRequestError(401, 'unauthorized')

/** Angemeldete App mit Konto und eigenen Schichten auf dem Bildschirm */
function setup() {
  const qc = createQueryClient()
  const loadMe = vi.fn(async () => ({ id: '1' }))
  const loadShifts = vi.fn(async () => {
    // Nach einigen Versuchen nachgeben, damit eine Schleife den Test scheitern statt hängen lässt.
    if (loadShifts.mock.calls.length > 5) return []
    throw UNAUTHORIZED
  })
  const observe = (queryKey: readonly string[], queryFn: () => Promise<unknown>) =>
    new QueryObserver(qc, { queryKey, queryFn, staleTime: Number.POSITIVE_INFINITY }).subscribe(() => undefined)
  qc.setQueryData(qk.me, { id: '1' })
  qc.setQueryData(qk.myShifts, [])
  observe(qk.me, loadMe)
  observe(qk.myShifts, loadShifts)
  return { qc, loadMe, loadShifts }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
const failingMutation = (qc: ReturnType<typeof createQueryClient>, err: unknown) =>
  qc
    .getMutationCache()
    .build(qc, { mutationFn: () => Promise.reject(err) })
    .execute(undefined)
    .catch(() => undefined)

describe('createQueryClient', () => {
  it('lädt genau das Konto neu, wenn der Server eine Abfrage mangels Sitzung ablehnt', async () => {
    const { qc, loadMe, loadShifts } = setup()
    await qc.invalidateQueries({ queryKey: qk.myShifts })
    await settle()
    expect(loadMe).toHaveBeenCalledTimes(1)
    expect(loadShifts).toHaveBeenCalledTimes(1)
  })

  it('lädt das Konto auch neu, wenn der Server eine Aktion mangels Sitzung ablehnt', async () => {
    const { qc, loadMe, loadShifts } = setup()
    await failingMutation(qc, UNAUTHORIZED)
    await settle()
    expect(loadMe).toHaveBeenCalledTimes(1)
    expect(loadShifts).not.toHaveBeenCalled()
  })

  it('lädt das Konto neu, wenn die Rechte nicht mehr reichen', async () => {
    const { qc, loadMe } = setup()
    await failingMutation(qc, new ApiRequestError(403, 'forbidden'))
    await settle()
    expect(loadMe).toHaveBeenCalledTimes(1)
  })

  it('hält ein falsches Passwort (ebenfalls Status 401) nicht für eine beendete Sitzung', async () => {
    const { qc, loadMe } = setup()
    await failingMutation(qc, new ApiRequestError(401, 'invalid_credentials'))
    await settle()
    expect(loadMe).not.toHaveBeenCalled()
  })
})

describe('refetchAfterOfflineStart', () => {
  afterEach(() => vi.restoreAllMocks())

  /** Startet die App mit einem gespeicherten Programm auf dem Bildschirm. `stop` beendet sie. */
  function start(online: boolean) {
    const connection = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
    const qc = createQueryClient()
    refetchAfterOfflineStart(qc)
    qc.mount()
    const load = vi.fn(async () => 'neu')
    qc.setQueryData(['programm'], 'gespeichert')
    const observer = new QueryObserver(qc, { queryKey: ['programm'], queryFn: load, refetchOnMount: false })
    const unsubscribe = observer.subscribe(() => undefined)
    return {
      qc,
      load,
      connect: async (value: boolean) => {
        connection.mockReturnValue(value)
        window.dispatchEvent(new Event(value ? 'online' : 'offline'))
        await settle()
      },
      stop: () => {
        unsubscribe()
        qc.unmount()
      },
    }
  }

  it('lädt nach einem Start ohne Verbindung nach, sobald das Gerät online ist, und danach je Wechsel einmal', async () => {
    const { qc, load, connect, stop } = start(false)
    await settle()
    expect(load).not.toHaveBeenCalled()

    await connect(true)
    expect(load).toHaveBeenCalledTimes(1)
    expect(qc.getQueryData(['programm'])).toBe('neu')

    await connect(false)
    await connect(true)
    expect(load).toHaveBeenCalledTimes(2)
    stop()
  })

  it('lädt nach einem Start mit Verbindung nichts doppelt', async () => {
    const { load, connect, stop } = start(true)
    await connect(true)
    expect(load).not.toHaveBeenCalled()
    await connect(false)
    await connect(true)
    expect(load).toHaveBeenCalledTimes(1)
    stop()
  })
})
