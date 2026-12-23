// @vitest-environment jsdom
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError, del, get, patch, post, put } from '../../api/client'
import { qk } from '../../api/queries'
import { createQueryClient } from '../../api/query-client'
import type { AvailabilitySlot, Me } from '../../api/types'
import { ToastProvider } from '../../components/Toast'
import '../../i18n'
import { HelperLayout } from './HelperLayout'
import { ProfilePage } from './ProfilePage'

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  get: vi.fn(),
  post: vi.fn(async () => undefined),
  patch: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
}))
const scans = vi.hoisted(() => ({ waiting: [] as unknown[] }))
vi.mock('../lead/scans', () => ({ useOwnScans: () => ({ waiting: scans.waiting, rejected: [], answer: null }) }))
vi.mock('idb-keyval', () => ({ del: vi.fn(async () => undefined), update: vi.fn(async () => undefined) }))

const ME: Me = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'helfer1@example.org',
  displayName: 'Testhelfer 1',
  phone: '+49 000 1',
  tshirtSize: 'M',
  birthYear: 1990,
  experience: null,
  isOrga: false,
  leadAreaIds: [],
  notifyEmail: 'fallback',
  pushDeviceCount: 0,
  createdAt: '2026-12-01T10:00:00.000Z',
}
const OTHER: Me = {
  ...ME,
  id: '22222222-2222-4222-8222-222222222222',
  email: 'helfer2@example.org',
  displayName: 'Testhelfer 2',
  phone: '+49 000 2',
}

const FESTIVAL = { id: 1, year: 2027, name: 'Testfestival', startsOn: '2027-08-13', endsOn: '2027-08-14' }
const AREAS = [
  { id: 1, name: 'Bar' },
  { id: 2, name: 'Küche' },
  { id: 3, name: 'Kasse' },
]
const slot = (from: string, to: string): AvailabilitySlot => ({
  kind: 'festival',
  startsAt: `2027-08-13T${from}:00.000Z`,
  endsAt: `2027-08-13T${to}:00.000Z`,
})
const MORNING = slot('06:00', '08:00')
const EVENING = slot('16:00', '18:00')

/** Konto auf dem Server */
let account: Me | null = ME
/** Wunschbereiche und Verfügbarkeit auf dem Server. `unreachable` nennt Pfade, die gerade nicht antworten. */
let preferences: number[] = []
let availability: AvailabilitySlot[] = []
let unreachable: string[] = []

beforeEach(() => {
  account = ME
  preferences = []
  availability = []
  unreachable = []
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.mocked(get)
    .mockReset()
    .mockImplementation(async (path) => {
      if (unreachable.includes(path)) throw new ApiRequestError(0, 'network')
      const answers: Record<string, unknown> = {
        '/auth/me': { user: account },
        '/push/key': { publicKey: null },
        '/festival/current': { festival: FESTIVAL },
        '/festival/areas': { areas: AREAS },
        '/me/preferences': { areaIds: preferences },
        '/me/availability': { slots: availability },
      }
      return answers[path]
    })
  vi.mocked(patch)
    .mockReset()
    .mockImplementation(async (_path, body) => {
      account = { ...(account as Me), ...(body as Partial<Me>) }
      return { user: account }
    })
  vi.mocked(put)
    .mockReset()
    .mockImplementation(async (path, body) => {
      if (path === '/me/preferences') preferences = (body as { areaIds: number[] }).areaIds
      else availability = (body as { slots: AvailabilitySlot[] }).slots
      return body
    })
  vi.mocked(del).mockReset()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/**
 * Öffnet das Profil. `cached` ist das Konto aus dem Offline-Speicher, `null` steht für eine App ohne Speicher.
 * `more` sind weitere gespeicherte Abfragen.
 */
function open(
  cached: Me | null,
  more: [readonly string[], unknown][] = [],
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  if (cached) qc.setQueryData(qk.me, cached)
  for (const [key, data] of more) qc.setQueryData(key, data)
  const router = createMemoryRouter(
    [
      { path: '/', element: <p>Startseite</p> },
      {
        path: '/helfer',
        element: <HelperLayout />,
        children: [
          { index: true, element: <p>Schichtenliste</p> },
          { path: 'profil', element: <ProfilePage /> },
        ],
      },
    ],
    { initialEntries: ['/helfer/profil'] },
  )
  render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { qc, router }
}

const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label)
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } })
const saveProfile = () => fireEvent.click(screen.getAllByRole('button', { name: 'Speichern' })[0] as HTMLElement)

describe('Meine Daten im Profil', () => {
  it('zeigt unveränderte Felder nach dem Laden vom Server und schreibt nur die geänderten zurück', async () => {
    // Auf einem anderen Gerät geändert: Im Offline-Speicher steht noch die alte Telefonnummer.
    account = { ...ME, phone: '+49 000 99' }
    open(ME)
    expect(field('Telefonnummer').value).toBe('+49 000 1')
    type('T-Shirt-Größe', 'XXL')
    await vi.waitFor(() => expect(field('Telefonnummer').value).toBe('+49 000 99'))
    expect(field('T-Shirt-Größe').value).toBe('XXL')

    saveProfile()
    await screen.findByText('Gespeichert.')

    expect(patch).toHaveBeenCalledWith('/me', { tshirtSize: 'XXL' })
    expect(account).toMatchObject({ phone: '+49 000 99', tshirtSize: 'XXL' })
  })

  it('schickt das Geburtsjahr als Zahl und zeigt nach dem Speichern wieder den Stand des Kontos', async () => {
    const { qc } = open(ME)
    type('Geburtsjahr', '1985')
    saveProfile()
    await screen.findByText('Gespeichert.')
    expect(patch).toHaveBeenCalledWith('/me', { birthYear: 1985 })

    act(() => void qc.setQueryData(qk.me, { ...ME, birthYear: 1986 }))
    await vi.waitFor(() => expect(field('Geburtsjahr').value).toBe('1986'))
  })

  it('behält, was während des Speicherns eingegeben wird', async () => {
    let answer: (value: { user: Me }) => void = () => undefined
    vi.mocked(patch).mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    open(ME)
    type('Name', 'Testhelfer Neu')
    saveProfile()
    await vi.waitFor(() => expect(patch).toHaveBeenCalled())
    type('Telefonnummer', '+49 000 55')
    answer({ user: { ...ME, displayName: 'Testhelfer Neu' } })
    await screen.findByText('Gespeichert.')
    expect(field('Telefonnummer').value).toBe('+49 000 55')
    // Der gespeicherte Name geht nicht noch einmal mit, er könnte auf einem anderen Gerät schon wieder geändert sein.
    saveProfile()
    await vi.waitFor(() => expect(patch).toHaveBeenLastCalledWith('/me', { phone: '+49 000 55' }))
  })

  it('schickt ein Feld nicht mit, das wieder auf dem alten Wert steht', async () => {
    // Auf einem anderen Gerät geändert, das Nachladen ist hier gescheitert.
    account = { ...ME, phone: '+49 000 99' }
    unreachable = ['/auth/me']
    open(ME)
    type('Telefonnummer', '+49 000 12')
    type('Telefonnummer', '+49 000 1')
    type('Name', 'Testhelfer Neu')
    saveProfile()
    await screen.findByText('Gespeichert.')
    expect(patch).toHaveBeenCalledWith('/me', { displayName: 'Testhelfer Neu' })
    expect(field('Telefonnummer').value).toBe('+49 000 99')
  })

  it('überschreibt mit einem zurückgestellten Feld auch nach dem Nachladen nichts', async () => {
    const { qc } = open(ME)
    type('Telefonnummer', '+49 000 12')
    type('Telefonnummer', '+49 000 1')
    account = { ...ME, phone: '+49 000 99' }
    await act(() => qc.invalidateQueries({ queryKey: qk.me, exact: true }))
    await vi.waitFor(() => expect(field('Telefonnummer').value).toBe('+49 000 99'))
    type('Name', 'Testhelfer Neu')
    saveProfile()
    await screen.findByText('Gespeichert.')
    expect(patch).toHaveBeenCalledWith('/me', { displayName: 'Testhelfer Neu' })
  })

  it('behält ein Feld, das während des Speicherns zurückgestellt wird', async () => {
    let answer: (value: { user: Me }) => void = () => undefined
    vi.mocked(patch).mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    open(ME)
    type('Name', 'Testhelfer Neu')
    saveProfile()
    await vi.waitFor(() => expect(patch).toHaveBeenCalled())
    type('Name', ME.displayName)
    answer({ user: { ...ME, displayName: 'Testhelfer Neu' } })
    await screen.findByText('Gespeichert.')
    expect(field('Name').value).toBe(ME.displayName)
  })

  it('übernimmt bei einem anderen Konto keine Eingaben des bisherigen', async () => {
    const { qc } = open(ME)
    type('Name', 'Eingabe von Testhelfer 1')
    // Ein anderer Tab hat das Konto gewechselt. Dieser lädt es neu, etwa beim Wechsel in den Vordergrund.
    account = OTHER
    await act(() => qc.invalidateQueries({ queryKey: qk.me, exact: true }))
    await screen.findByText('helfer2@example.org')
    expect(field('Name').value).toBe('Testhelfer 2')
  })
})

/** Karte im Profil anhand ihrer Überschrift, sobald sie da ist */
async function card(title: string) {
  const heading = await screen.findByRole('heading', { name: title })
  return within(heading.closest('.card') as HTMLElement)
}
type CardQueries = Awaited<ReturnType<typeof card>>
const button = (c: CardQueries, name: string) => c.getByRole<HTMLButtonElement>('button', { name })
/**
 * Hält die Antwort auf ein Speichern zurück, bis der Test sie auslöst. Der Server übernimmt die Daten sofort. Mit
 * `lost` geht die Antwort verloren.
 */
function holdSave() {
  let answer: (lost?: 'lost') => void = () => undefined
  const save = vi.mocked(put).getMockImplementation()
  vi.mocked(put).mockImplementationOnce(async (path, body) => {
    const saved = await save?.(path, body)
    const lost = await new Promise((resolve) => {
      answer = resolve
    })
    if (lost) throw new ApiRequestError(0, 'network')
    return saved
  })
  return (lost?: 'lost') => act(async () => answer(lost))
}

/** Angezeigte Zeiten, z. B. „08:00–10:00“ */
const times = (c: CardQueries) =>
  c.queryAllByRole('listitem').map((item) => item.textContent?.match(/\d\d:\d\d–\d\d:\d\d/)?.[0])
const add = (c: CardQueries, from: string, to: string) => {
  fireEvent.change(c.getByLabelText('Von'), { target: { value: from } })
  fireEvent.change(c.getByLabelText('Bis'), { target: { value: to } })
  fireEvent.click(button(c, 'Hinzufügen'))
}

describe('Wunschbereiche', () => {
  const checked = (c: CardQueries) =>
    AREAS.filter((area) => button(c, area.name).getAttribute('aria-pressed') === 'true').map((area) => area.id)

  it('lässt sich ohne den Stand vom Server nicht ändern, damit Speichern dort nichts löscht', async () => {
    preferences = [1]
    unreachable = ['/me/preferences']
    open(ME)
    const c = await card('Wunschbereiche')
    await c.findByText(/Keine Verbindung zum Server/)
    expect(c.queryByRole('button', { name: 'Küche' })).toBeNull()
    expect(c.queryByRole('button', { name: 'Speichern' })).toBeNull()

    unreachable = []
    fireEvent.click(button(c, 'Erneut versuchen'))
    await c.findByRole('button', { name: 'Küche' })
    expect(checked(c)).toEqual([1])
    fireEvent.click(button(c, 'Küche'))
    fireEvent.click(button(c, 'Speichern'))
    await screen.findByText('Gespeichert.')
    expect(preferences).toEqual([1, 2])
  })

  it('übernimmt nur die eigenen Änderungen in den Stand, den der Server inzwischen hat', async () => {
    preferences = [1]
    const { qc } = open(ME)
    const c = await card('Wunschbereiche')
    fireEvent.click(await c.findByRole('button', { name: 'Küche' }))
    fireEvent.click(button(c, 'Bar'))
    expect(checked(c)).toEqual([2])

    // Auf einem anderen Gerät kam „Kasse“ dazu.
    preferences = [1, 3]
    await act(() => qc.invalidateQueries({ queryKey: qk.preferences }))
    await vi.waitFor(() => expect(checked(c)).toEqual([2, 3]))
    fireEvent.click(button(c, 'Speichern'))
    await screen.findByText('Gespeichert.')
    expect([...preferences].sort()).toEqual([2, 3])
    expect(button(c, 'Speichern').disabled).toBe(true)

    // Nach dem Speichern gilt wieder der Server: „Küche“ ist auf dem anderen Gerät inzwischen abgewählt.
    preferences = [3]
    await act(() => qc.invalidateQueries({ queryKey: qk.preferences }))
    await vi.waitFor(() => expect(checked(c)).toEqual([3]))
  })

  it('löscht beim Speichern nichts, was der Server hat und das Gerät noch nicht kennt', async () => {
    // Im Offline-Speicher steht nur „Bar“, auf einem anderen Gerät kam „Kasse“ dazu. Das Nachladen ist gescheitert.
    preferences = [1, 3]
    unreachable = ['/me/preferences']
    open(ME, [[qk.preferences, [1]]])
    const c = await card('Wunschbereiche')
    fireEvent.click(await c.findByRole('button', { name: 'Küche' }))
    fireEvent.click(button(c, 'Speichern'))
    await c.findByText(/Keine Verbindung zum Server/)
    expect(put).not.toHaveBeenCalled()
    expect(checked(c)).toEqual([1, 2])

    unreachable = []
    fireEvent.click(button(c, 'Speichern'))
    await screen.findByText('Gespeichert.')
    expect(preferences).toEqual([1, 3, 2])
    expect(checked(c)).toEqual([1, 2, 3])
  })

  it('behält, was während des Speicherns angekreuzt wird, und lässt es danach speichern', async () => {
    const answer = holdSave()
    const { qc } = open(ME)
    const c = await card('Wunschbereiche')
    fireEvent.click(await c.findByRole('button', { name: 'Bar' }))
    fireEvent.click(button(c, 'Speichern'))
    await vi.waitFor(() => expect(put).toHaveBeenCalledWith('/me/preferences', { areaIds: [1] }))
    fireEvent.click(button(c, 'Kasse'))
    await answer()
    await screen.findByText('Gespeichert.')

    expect(checked(c)).toEqual([1, 3])
    // „Bar“ ist gespeichert und zählt nicht mehr als Änderung: Nimmt ein anderes Gerät es heraus, bleibt es draußen.
    preferences = []
    await act(() => qc.invalidateQueries({ queryKey: qk.preferences }))
    await vi.waitFor(() => expect(checked(c)).toEqual([3]))
    fireEvent.click(button(c, 'Speichern'))
    await vi.waitFor(() => expect(preferences).toEqual([3]))
  })

  it('bietet Speichern nur an, solange sich etwas unterscheidet', async () => {
    preferences = [1]
    open(ME)
    const c = await card('Wunschbereiche')
    const bar = await c.findByRole('button', { name: 'Bar' })
    expect(button(c, 'Speichern').disabled).toBe(true)
    fireEvent.click(bar)
    expect(button(c, 'Speichern').disabled).toBe(false)
    fireEvent.click(bar)
    expect(button(c, 'Speichern').disabled).toBe(true)
  })
})

describe('Wunschbereiche, zurückgenommene Änderungen', () => {
  it('zählen nicht: Speichern löscht damit nichts, was ein anderes Gerät eingetragen hat', async () => {
    preferences = [1, 3]
    unreachable = ['/me/preferences']
    open(ME, [[qk.preferences, [1]]])
    const c = await card('Wunschbereiche')
    fireEvent.click(await c.findByRole('button', { name: 'Kasse' }))
    fireEvent.click(button(c, 'Kasse'))
    expect(button(c, 'Speichern').disabled).toBe(true)

    unreachable = []
    fireEvent.click(button(c, 'Küche'))
    fireEvent.click(button(c, 'Speichern'))
    await screen.findByText('Gespeichert.')
    expect(preferences).toEqual([1, 3, 2])
  })

  it('zählen auch nach dem Nachladen nicht', async () => {
    preferences = [1]
    const { qc } = open(ME)
    const c = await card('Wunschbereiche')
    fireEvent.click(await c.findByRole('button', { name: 'Kasse' }))
    fireEvent.click(button(c, 'Kasse'))
    preferences = [1, 3]
    await act(() => qc.invalidateQueries({ queryKey: qk.preferences }))
    await vi.waitFor(() => expect(button(c, 'Kasse').getAttribute('aria-pressed')).toBe('true'))
    expect(button(c, 'Speichern').disabled).toBe(true)
  })

  it('zählen, wenn die Änderung in dem Moment schon gespeichert wird', async () => {
    const answer = holdSave()
    open(ME)
    const c = await card('Wunschbereiche')
    fireEvent.click(await c.findByRole('button', { name: 'Bar' }))
    fireEvent.click(button(c, 'Speichern'))
    await vi.waitFor(() => expect(preferences).toEqual([1]))
    fireEvent.click(button(c, 'Bar'))
    await answer()
    await screen.findByText('Gespeichert.')
    expect(button(c, 'Bar').getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(button(c, 'Speichern'))
    await vi.waitFor(() => expect(preferences).toEqual([]))
  })
})

describe('Rücknahme während eines Speicherns, dessen Antwort verloren geht', () => {
  it('gilt für Wunschbereiche', async () => {
    const answer = holdSave()
    open(ME)
    const c = await card('Wunschbereiche')
    fireEvent.click(await c.findByRole('button', { name: 'Bar' }))
    fireEvent.click(button(c, 'Speichern'))
    await vi.waitFor(() => expect(preferences).toEqual([1]))
    fireEvent.click(button(c, 'Bar'))
    await answer('lost')
    await c.findByText(/Keine Verbindung zum Server/)

    fireEvent.click(button(c, 'Küche'))
    fireEvent.click(button(c, 'Speichern'))
    await vi.waitFor(() => expect(preferences).toEqual([2]))
  })

  it('gilt für die Verfügbarkeit', async () => {
    const answer = holdSave()
    open(ME)
    const c = await card('Verfügbarkeit')
    await c.findByRole('button', { name: 'Hinzufügen' })
    add(c, '08:00', '10:00')
    fireEvent.click(button(c, 'Speichern'))
    await vi.waitFor(() => expect(availability).toEqual([MORNING]))
    fireEvent.click(button(c, 'Entfernen'))
    await answer('lost')
    await c.findByText(/Keine Verbindung zum Server/)

    add(c, '18:00', '20:00')
    fireEvent.click(button(c, 'Speichern'))
    await vi.waitFor(() => expect(availability).toEqual([EVENING]))
  })

  it('gilt für „Meine Daten“', async () => {
    let lose: (err: unknown) => void = () => undefined
    vi.mocked(patch).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          lose = reject
        }),
    )
    open(ME)
    type('Name', 'Testhelfer Neu')
    saveProfile()
    await vi.waitFor(() => expect(patch).toHaveBeenCalled())
    type('Name', ME.displayName)
    await act(async () => lose(new ApiRequestError(0, 'network')))
    await screen.findByText(/Keine Verbindung zum Server/)

    saveProfile()
    await vi.waitFor(() => expect(patch).toHaveBeenLastCalledWith('/me', { displayName: ME.displayName }))
  })
})

describe('Karten im Profil ohne die Daten zum Festival', () => {
  it.each([
    ['Wunschbereiche', '/festival/areas', { areas: [] }],
    ['Verfügbarkeit', '/festival/current', { festival: null }],
  ])('%s: meldet einen Fehler, fehlt aber, wenn es nichts anzubieten gibt', async (title, path, empty) => {
    unreachable = [path]
    const { qc } = open(ME)
    await (await card(title)).findByText(/Keine Verbindung zum Server/)

    unreachable = []
    const answer = vi.mocked(get).getMockImplementation()
    vi.mocked(get).mockImplementation(async (asked) => (asked === path ? empty : answer?.(asked)))
    await act(() => qc.invalidateQueries())
    await vi.waitFor(() => expect(screen.queryByRole('heading', { name: title })).toBeNull())
  })
})

describe('Verfügbarkeit', () => {
  it('nimmt keine Zeit ohne Beginn an', async () => {
    open(ME)
    const c = await card('Verfügbarkeit')
    await c.findByRole('button', { name: 'Hinzufügen' })
    add(c, '', '18:00')
    expect(times(c)).toEqual([])
    c.getByRole('alert')
  })

  it('löscht mit einer hinzugefügten und wieder entfernten Zeit nichts, was ein anderes Gerät eingetragen hat', async () => {
    availability = [EVENING]
    unreachable = ['/me/availability']
    open(ME, [[qk.availability, []]])
    const c = await card('Verfügbarkeit')
    await c.findByRole('button', { name: 'Hinzufügen' })
    add(c, '18:00', '20:00')
    fireEvent.click(button(c, 'Entfernen'))
    expect(button(c, 'Speichern').disabled).toBe(true)

    unreachable = []
    add(c, '08:00', '10:00')
    fireEvent.click(button(c, 'Speichern'))
    await screen.findByText('Gespeichert.')
    expect(availability).toEqual([MORNING, EVENING])
  })

  it('merkt sich keine zurückgenommenen Änderungen, die nach dem Nachladen etwas überschreiben', async () => {
    availability = [MORNING]
    const { qc } = open(ME)
    const c = await card('Verfügbarkeit')
    await c.findByRole('button', { name: 'Hinzufügen' })
    // Den Abend hinzufügen und wieder entfernen, den Morgen entfernen und wieder hinzufügen.
    add(c, '18:00', '20:00')
    fireEvent.click(c.getAllByRole('button', { name: 'Entfernen' })[1] as HTMLElement)
    fireEvent.click(button(c, 'Entfernen'))
    add(c, '08:00', '10:00')
    expect(times(c)).toEqual(['08:00–10:00'])
    // Ein anderes Gerät macht es umgekehrt.
    availability = [EVENING]
    await act(() => qc.invalidateQueries({ queryKey: qk.availability }))
    await vi.waitFor(() => expect(times(c)).toEqual(['18:00–20:00']))
    expect(button(c, 'Speichern').disabled).toBe(true)
  })

  it('behält eine Zeit, die während des Speicherns wieder entfernt wird, als Änderung', async () => {
    const answer = holdSave()
    open(ME)
    const c = await card('Verfügbarkeit')
    await c.findByRole('button', { name: 'Hinzufügen' })
    add(c, '08:00', '10:00')
    fireEvent.click(button(c, 'Speichern'))
    await vi.waitFor(() => expect(availability).toEqual([MORNING]))
    fireEvent.click(button(c, 'Entfernen'))
    await answer()
    await screen.findByText('Gespeichert.')
    expect(times(c)).toEqual([])
    fireEvent.click(button(c, 'Speichern'))
    await vi.waitFor(() => expect(availability).toEqual([]))
  })

  it('lässt sich ohne den Stand vom Server nicht ändern, damit Speichern dort nichts löscht', async () => {
    availability = [MORNING]
    unreachable = ['/me/availability']
    open(ME)
    const c = await card('Verfügbarkeit')
    await c.findByText(/Keine Verbindung zum Server/)
    expect(c.queryByRole('button', { name: 'Hinzufügen' })).toBeNull()
    expect(c.queryByRole('button', { name: 'Speichern' })).toBeNull()

    unreachable = []
    fireEvent.click(button(c, 'Erneut versuchen'))
    await c.findByRole('button', { name: 'Hinzufügen' })
    expect(times(c)).toEqual(['08:00–10:00'])
  })

  it('übernimmt nur die eigenen Änderungen in den Stand, den der Server inzwischen hat', async () => {
    availability = [MORNING]
    const { qc } = open(ME)
    const c = await card('Verfügbarkeit')
    await c.findByRole('button', { name: 'Hinzufügen' })
    add(c, '12:00', '14:00')
    fireEvent.click(c.getAllByRole('button', { name: 'Entfernen' })[0] as HTMLElement)
    expect(times(c)).toEqual(['12:00–14:00'])

    // Auf einem anderen Gerät kam eine Zeit am Abend dazu.
    availability = [MORNING, EVENING]
    await act(() => qc.invalidateQueries({ queryKey: qk.availability }))
    await vi.waitFor(() => expect(times(c)).toEqual(['12:00–14:00', '18:00–20:00']))
    fireEvent.click(button(c, 'Speichern'))
    await screen.findByText('Gespeichert.')
    expect(availability).toEqual([slot('10:00', '12:00'), EVENING])
    expect(button(c, 'Speichern').disabled).toBe(true)

    // Nach dem Speichern gilt wieder der Server: Auf dem anderen Gerät ist nur noch der Morgen eingetragen.
    availability = [MORNING]
    await act(() => qc.invalidateQueries({ queryKey: qk.availability }))
    await vi.waitFor(() => expect(times(c)).toEqual(['08:00–10:00']))
  })

  it('löscht beim Speichern nichts, was der Server hat und das Gerät noch nicht kennt', async () => {
    // Im Offline-Speicher steht nur der Morgen, auf einem anderen Gerät kam der Abend dazu.
    availability = [MORNING, EVENING]
    unreachable = ['/me/availability']
    open(ME, [[qk.availability, [MORNING]]])
    const c = await card('Verfügbarkeit')
    await c.findByRole('button', { name: 'Hinzufügen' })
    add(c, '12:00', '14:00')
    fireEvent.click(button(c, 'Speichern'))
    await c.findByText(/Keine Verbindung zum Server/)
    expect(put).not.toHaveBeenCalled()
    expect(times(c)).toEqual(['08:00–10:00', '12:00–14:00'])

    unreachable = []
    fireEvent.click(button(c, 'Speichern'))
    await screen.findByText('Gespeichert.')
    expect(availability).toEqual([MORNING, slot('10:00', '12:00'), EVENING])
    expect(times(c)).toEqual(['08:00–10:00', '12:00–14:00', '18:00–20:00'])
  })

  it('behält, was während des Speicherns eingetragen wird, und lässt es danach speichern', async () => {
    const answer = holdSave()
    const { qc } = open(ME)
    const c = await card('Verfügbarkeit')
    await c.findByRole('button', { name: 'Hinzufügen' })
    add(c, '08:00', '10:00')
    fireEvent.click(button(c, 'Speichern'))
    await vi.waitFor(() => expect(put).toHaveBeenCalledWith('/me/availability', { slots: [MORNING] }))
    add(c, '18:00', '20:00')
    await answer()
    await screen.findByText('Gespeichert.')

    expect(times(c)).toEqual(['08:00–10:00', '18:00–20:00'])
    // Der Morgen ist gespeichert und zählt nicht mehr als Änderung: Entfernt ihn ein anderes Gerät, bleibt er weg.
    availability = []
    await act(() => qc.invalidateQueries({ queryKey: qk.availability }))
    await vi.waitFor(() => expect(times(c)).toEqual(['18:00–20:00']))
    fireEvent.click(button(c, 'Speichern'))
    await vi.waitFor(() => expect(availability).toEqual([EVENING]))
  })

  it('bietet Speichern nur an, solange sich etwas unterscheidet', async () => {
    availability = [MORNING]
    open(ME)
    const c = await card('Verfügbarkeit')
    await c.findByRole('button', { name: 'Hinzufügen' })
    expect(button(c, 'Speichern').disabled).toBe(true)
    fireEvent.click(button(c, 'Entfernen'))
    expect(times(c)).toEqual([])
    expect(button(c, 'Speichern').disabled).toBe(false)
    add(c, '08:00', '10:00')
    expect(times(c)).toEqual(['08:00–10:00'])
    expect(button(c, 'Speichern').disabled).toBe(true)
  })
})

describe('Helferbereich ohne Antwort vom Server', () => {
  it('meldet die fehlende Verbindung statt „Bitte anmelden“ und zeigt nach dem Wiederholen das Profil', async () => {
    unreachable = ['/auth/me']
    open(null)
    await screen.findByText(/Keine Verbindung zum Server/)
    expect(screen.queryByText('Dafür brauchst du ein Konto.')).toBeNull()

    unreachable = []
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect((await screen.findByLabelText<HTMLInputElement>('Telefonnummer')).value).toBe(ME.phone)
  })

  it('zeigt die Anmeldung, wenn der Server kein Konto nennt', async () => {
    account = null
    open(null)
    await screen.findByText('Dafür brauchst du ein Konto.')
  })
})

describe('Ohne Netz während der Nutzung', () => {
  afterEach(() => onlineManager.setOnline(true))

  /** Erst nach der Wartezeit vor der ersten Wiederholung (1 Sekunde) steht fest, dass die Abfrage wartet. */
  const LATER = { timeout: 3000 }

  /** Das Gerät ist offline gegangen, während die App offen war. TanStack Query wartet dann mit den Wiederholungen. */
  function goOffline(paths: string[]) {
    unreachable = paths
    act(() => onlineManager.setOnline(false))
  }
  const goOnline = () => {
    unreachable = []
    act(() => onlineManager.setOnline(true))
  }

  it('sagt in den Karten des Profils, dass die Verbindung fehlt, und lädt danach von selbst weiter', async () => {
    goOffline(['/me/preferences', '/me/availability', '/push/key'])
    open(ME, [], createQueryClient())
    const areas = await card('Wunschbereiche')
    await areas.findByText(/Sobald du wieder online bist/, {}, LATER)
    expect(areas.queryByRole('button')).toBeNull()
    await (await card('Verfügbarkeit')).findByText(/Sobald du wieder online bist/, {}, LATER)
    const push = within(screen.getByTestId('push-section'))
    await push.findByText(/Keine Verbindung zum Server/, {}, LATER)
    expect(push.queryByText('Wird geprüft …')).toBeNull()

    goOnline()
    await areas.findByRole('button', { name: 'Küche' }, LATER)
  })

  it('sagt es auch im Helferbereich, wenn kein Konto gespeichert ist', async () => {
    goOffline(['/auth/me'])
    open(null, [], createQueryClient())
    await screen.findByText(/Sobald du wieder online bist/, {}, LATER)
    goOnline()
    await screen.findByLabelText('Telefonnummer', {}, LATER)
  })
})

describe('Konto löschen', () => {
  it('meldet das Löschen und wechselt zur Startseite, auch wenn inzwischen ein anderer Reiter offen ist', async () => {
    let answer: () => void = () => undefined
    vi.mocked(del).mockReturnValue(
      new Promise((resolve) => {
        answer = () => resolve(undefined)
      }),
    )
    const { router } = open(ME)
    fireEvent.click(screen.getByRole('button', { name: 'Konto löschen' }))
    type('Passwort', 'e2e-passwort-123')
    fireEvent.click(screen.getByRole('button', { name: 'Konto endgültig löschen' }))
    await vi.waitFor(() => expect(del).toHaveBeenCalledWith('/me', { password: 'e2e-passwort-123' }))
    fireEvent.click(screen.getByRole('link', { name: 'Meine Schichten' }))
    await screen.findByText('Schichtenliste')

    account = null
    answer()

    await screen.findByText('Dein Konto ist gelöscht.')
    expect(router.state.location.pathname).toBe('/')
    expect(screen.queryByText('Schichtenliste')).toBeNull()
  })
})

describe('Abmelden mit wartenden Scans', () => {
  afterEach(() => {
    scans.waiting = []
  })

  it('fragt nach, weil sie dabei verloren gehen', async () => {
    scans.waiting = [{}, {}]
    const confirm = vi.fn(() => false)
    vi.stubGlobal('confirm', confirm)
    const { router } = open(ME)
    const logout = () => fireEvent.click(screen.getByRole('button', { name: 'Abmelden' }))
    logout()
    expect(confirm).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('2 Scans'))
    expect(post).not.toHaveBeenCalledWith('/auth/logout', undefined)
    confirm.mockReturnValue(true)
    logout()
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/'))
    expect(post).toHaveBeenCalledWith('/auth/logout', undefined)
  })

  it('fragt ohne wartende Scans nicht', async () => {
    const confirm = vi.fn(() => false)
    vi.stubGlobal('confirm', confirm)
    const { router } = open(ME)
    fireEvent.click(screen.getByRole('button', { name: 'Abmelden' }))
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/'))
    expect(confirm).not.toHaveBeenCalled()
  })
})
