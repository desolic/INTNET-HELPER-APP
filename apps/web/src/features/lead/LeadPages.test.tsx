// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../i18n'
import { ApiRequestError, get, post } from '../../api/client'
import { qk } from '../../api/queries'
import type { LeadArea, LeadAssignment, LeadShift } from '../../api/types'
import { sha256 } from '../../lib/hash'
import { LeadAreaPage, LeadIndexPage, LeadLayout, LeadScanPage } from './LeadPages'
import { useSendScans } from './scans'
import { useQrReader } from './use-qr-reader'

const store = vi.hoisted(() => new Map<string, unknown>())
vi.mock('idb-keyval', () => ({
  del: vi.fn(),
  update: vi.fn(async (key: string, updater: (old: unknown) => unknown) => {
    store.set(key, updater(store.get(key)))
  }),
}))
vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  get: vi.fn(),
  post: vi.fn(),
}))
// Kamera und Decoder haben eigene Tests. Hier liefert `scan` den Inhalt eines Codes.
vi.mock('./use-camera', () => ({ useCamera: () => ({ stream: null, state: 'paused', start: vi.fn() }) }))
vi.mock('./use-qr-reader', () => ({ useQrReader: vi.fn(() => false) }))

const MINUTE = 60_000
const iso = (minutes: number) => new Date(Date.now() + minutes * MINUTE).toISOString()
const CODE = 'ROA1:testhelfer-1'

const person = (id: string, values: Partial<LeadAssignment> = {}): LeadAssignment => ({
  id,
  status: 'confirmed',
  displayName: `Testhelfer ${id}`,
  phone: '+49 000 1',
  experience: null,
  checkedInAt: null,
  checkedOutAt: null,
  continuing: false,
  qrHash: `hash-${id}`,
  ...values,
})
const shift = (id: number, from: number, assignments: LeadAssignment[]): LeadShift => ({
  id,
  title: `Schicht ${id}`,
  kind: 'regular',
  startsAt: iso(from),
  endsAt: iso(from + 120),
  capacity: 3,
  requiredCount: 2,
  assignments,
})

let me: { id: string; isOrga: boolean; leadAreaIds: number[] }
let area: LeadArea
/** Antworten des Servers auf POST, je Pfad */
let answers: Record<string, () => unknown>

beforeEach(() => {
  store.clear()
  me = { id: 'ich', isOrga: false, leadAreaIds: [7] }
  area = { area: { id: 7, name: 'Bar' }, now: iso(0), earlyMinutes: 60, toleranceMinutes: 10, shifts: [] }
  answers = {}
  vi.mocked(get)
    .mockReset()
    .mockImplementation(async (path) => {
      if (path === '/auth/me') return { user: me }
      if (path === '/festival/areas') {
        return {
          areas: [
            { id: 7, name: 'Bar' },
            { id: 8, name: 'Küche' },
          ],
        }
      }
      if (path === '/lead/areas/7') return { ...area, now: iso(0) }
      throw new ApiRequestError(404, 'not_found')
    })
  vi.mocked(post)
    .mockReset()
    .mockImplementation(async (path) => answers[path]?.())
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: (_name: string, run: () => Promise<unknown>) => Promise.resolve().then(run) },
  })
})
afterEach(async () => {
  cleanup()
  vi.unstubAllGlobals()
  // Die Warteschlange lebt im Modul weiter, der Speicher ist aber je Test neu.
  store.clear()
  await (await import('../../api/scan-queue')).loadScans()
})

/** Wie components/Layout.tsx: sendet wartende Scans auf jeder Seite. */
function Shell() {
  useSendScans()
  return <Outlet />
}

function open(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  qc.setQueryData(qk.me, me)
  const lead = [
    { index: true, element: <LeadIndexPage /> },
    { path: ':areaId', element: <LeadAreaPage /> },
    { path: ':areaId/scannen', element: <LeadScanPage /> },
  ]
  const router = createMemoryRouter(
    [{ element: <Shell />, children: [{ path: '/bereich', element: <LeadLayout />, children: lead }] }],
    { initialEntries: [path] },
  )
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return router
}

const row = (id: string) => screen.getByText(`Testhelfer ${id}`).closest('li') as HTMLElement
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const sent = (path: string) =>
  vi
    .mocked(post)
    .mock.calls.filter(([p]) => p === path)
    .map(([, body]) => body)

describe('Auswahl des Bereichs', () => {
  it('führt mit nur einem Bereich direkt dorthin', async () => {
    const router = open('/bereich')
    await screen.findByRole('heading', { name: 'Bar' })
    expect(router.state.location.pathname).toBe('/bereich/7')
  })

  it('zeigt der Orga alle Bereiche (LH-NF-06)', async () => {
    me = { id: 'ich', isOrga: true, leadAreaIds: [] }
    open('/bereich')
    expect((await screen.findByRole('link', { name: /Bar/ })).getAttribute('href')).toBe('/bereich/7')
    expect(screen.getByRole('link', { name: /Küche/ })).toBeTruthy()
  })

  it.each(['/bereich/8', '/bereich/8/scannen', '/bereich/x'])(
    'zeigt %s nicht, wenn die Person den Bereich nicht leitet, und fragt den Server nicht danach',
    async (path) => {
      open(path)
      await screen.findByText(/nicht gefunden|gibt es nicht/i)
      expect(vi.mocked(get).mock.calls.filter(([p]) => p.startsWith('/lead'))).toEqual([])
    },
  )
})

describe('Übersicht (LH-F-80, LH-F-81)', () => {
  it('zeigt je Person Stand, Telefonnummer und die passenden Knöpfe', async () => {
    area.shifts = [
      shift(1, -240, [person('vorbei')]),
      shift(2, -60, [
        person('fehlt'),
        person('da', { checkedInAt: iso(-60) }),
        person('weg', { checkedInAt: iso(-60), checkedOutAt: iso(-5) }),
        person('wartet', { status: 'pending_approval', phone: null }),
      ]),
      shift(3, 90, [person('spaeter')]),
    ]
    open('/bereich/7')
    await screen.findByText('Testhelfer fehlt')
    const buttons = (id: string) =>
      within(row(id))
        .queryAllByRole('button')
        .map((b) => b.textContent)
    expect(row('fehlt').textContent).toContain('Fehlt')
    expect(within(row('fehlt')).getByRole('link').getAttribute('href')).toBe('tel:+490001')
    expect(buttons('fehlt')).toEqual(['Einchecken'])
    expect(buttons('da')).toEqual(['Zurücknehmen', 'Schichtende'])
    expect(buttons('weg')).toEqual(['Zurücknehmen'])
    expect(buttons('wartet')).toEqual([])
    // Früher als earlyMinutes vor Beginn gibt es noch keinen Check-in.
    expect(buttons('spaeter')).toEqual([])
    expect(screen.getByText('2 von 2 da')).toBeTruthy()

    expect(screen.queryByText('Testhelfer vorbei')).toBeNull()
    const past = screen.getByText(/^Vorbei/).closest('details') as HTMLDetailsElement
    past.open = true
    await screen.findByText('Testhelfer vorbei')
    expect(buttons('vorbei')).toEqual(['War da'])
  })

  it.each([
    ['Einchecken', {}, { type: 'check_in' }],
    ['Schichtende', { checkedInAt: iso(-30) }, { type: 'check_out' }],
    ['Zurücknehmen', { checkedInAt: iso(-30) }, { type: 'check_in', undo: true }],
    ['Zurücknehmen', { checkedInAt: iso(-30), checkedOutAt: iso(-5) }, { type: 'check_out', undo: true }],
  ])('trägt „%s“ ein und lädt den neuen Stand', async (label, values, body) => {
    area.shifts = [shift(1, -60, [person('1', values)])]
    open('/bereich/7')
    await screen.findByText('Testhelfer 1')
    const loads = () => vi.mocked(get).mock.calls.filter(([p]) => p === '/lead/areas/7').length
    const before = loads()
    click(`${label}: Testhelfer 1`)
    await vi.waitFor(() => expect(loads()).toBe(before + 1))
    expect(sent('/lead/assignments/1/attendance')).toEqual([body])
  })

  it('zeigt bei einer Person, warum der Eintrag nicht ging', async () => {
    area.shifts = [shift(1, -60, [person('1'), person('2')])]
    answers['/lead/assignments/1/attendance'] = () => {
      throw new ApiRequestError(0, 'network')
    }
    open('/bereich/7')
    await screen.findByText('Testhelfer 1')
    click('Einchecken: Testhelfer 1')
    await within(row('1')).findByRole('alert')
    expect(within(row('2')).queryByRole('alert')).toBeNull()
  })

  it('gibt frei und lehnt nur nach Rückfrage ab (LH-F-14)', async () => {
    const experience = 'Zapfen'
    area.shifts = [
      shift(1, 30, [
        person('1', { status: 'pending_approval', experience }),
        person('2', { status: 'pending_approval' }),
      ]),
    ]
    open('/bereich/7')
    const fold = (await screen.findByText(/^Offene Freigaben/)).closest('details') as HTMLDetailsElement
    expect(fold.textContent).toContain('2')
    fold.open = true
    await screen.findByText(/Zapfen/)
    click('Freigeben: Testhelfer 1')
    await vi.waitFor(() => expect(sent('/lead/assignments/1/decision')).toEqual([{ approve: true }]))

    const confirm = vi.fn(() => false)
    vi.stubGlobal('confirm', confirm)
    click('Ablehnen: Testhelfer 2')
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Testhelfer 2'))
    expect(sent('/lead/assignments/2/decision')).toEqual([])
    confirm.mockReturnValue(true)
    click('Ablehnen: Testhelfer 2')
    await vi.waitFor(() => expect(sent('/lead/assignments/2/decision')).toEqual([{ approve: false }]))
  })
})

describe('Scanner (LH-F-82)', () => {
  /** Hält einen Code vor die Kamera. */
  const scan = (text: string) => act(async () => vi.mocked(useQrReader).mock.lastCall?.[2](text))
  const result = () => screen.getByRole('status')
  const assignment = (values = {}) => ({
    id: '1',
    displayName: 'Testhelfer 1',
    title: null,
    startsAt: iso(-60),
    endsAt: iso(60),
    checkedInAt: iso(0),
    checkedOutAt: null,
    ...values,
  })
  const reject = (code: string, details: object) => () => {
    throw new ApiRequestError(409, code, { displayName: 'Testhelfer 1', ...details })
  }

  beforeEach(async () => {
    area.shifts = [shift(1, -60, [person('1', { qrHash: await sha256(CODE) })])]
  })
  const start = async () => {
    open('/bereich/7/scannen')
    await screen.findByText('Testhelfer 1')
  }

  it('checkt ein, zeigt den Namen und nimmt den Eintrag auf Wunsch zurück', async () => {
    answers['/lead/scan'] = () => ({ action: 'check_in', assignment: assignment() })
    await start()
    await scan(CODE)
    await within(result()).findByText(/Eingecheckt um/)
    expect(sent('/lead/scan')).toMatchObject([{ accountId: 'ich', areaId: 7, qrPayload: CODE, ageSeconds: 0 }])
    expect(result().textContent).toContain('Testhelfer 1')
    fireEvent.click(within(result()).getByRole('button', { name: 'Zurücknehmen' }))
    await within(result()).findByText('Zurückgenommen.')
    expect(sent('/lead/assignments/1/attendance')).toEqual([{ type: 'check_in', undo: true }])
  })

  it('ändert bei einem zweiten Scan nichts und bietet das Schichtende an', async () => {
    answers['/lead/scan'] = () => ({ action: null, assignment: assignment({ checkedInAt: iso(-30) }) })
    await start()
    await scan(CODE)
    await within(result()).findByText(/Schon da seit/)
    fireEvent.click(within(result()).getByRole('button', { name: 'Geht jetzt' }))
    await within(result()).findByText('Schichtende eingetragen.')
    expect(sent('/lead/assignments/1/attendance')).toEqual([{ type: 'check_out' }])
  })

  it('erkennt fremde Codes und schickt sie nicht an den Server', async () => {
    await start()
    await scan('https://example.org')
    expect(result().textContent).toContain('Das ist kein QR-Code aus der Helfer-App.')
    expect(sent('/lead/scan')).toEqual([])
  })

  it('zeigt ohne Verbindung den Namen und merkt sich den Scan (LH-NF-02)', async () => {
    answers['/lead/scan'] = () => {
      throw new ApiRequestError(0, 'network')
    }
    await start()
    await scan(CODE)
    await within(result()).findByText(/Wird gesendet, sobald/)
    expect(result().textContent).toContain('Testhelfer 1')
    expect(store.get('roa-scans')).toMatchObject([{ qrPayload: CODE, displayName: 'Testhelfer 1' }])
    await screen.findByText(/Ein Scan wartet auf Verbindung/)
    await screen.findByText('Gescannt, wird gesendet')

    answers['/lead/scan'] = () => ({ action: 'check_in', assignment: assignment() })
    act(() => void window.dispatchEvent(new Event('online')))
    await within(result()).findByText(/Eingecheckt um/)
    expect(store.get('roa-scans')).toEqual([])
    const ids = sent('/lead/scan').map((body) => (body as { clientId: string }).clientId)
    expect(new Set(ids).size).toBe(1)
  })

  it('bietet bei fehlender Freigabe an, sie nachzuholen, und scannt danach noch einmal', async () => {
    answers['/lead/scan'] = reject('assignment_not_approved', { assignmentId: '1' })
    await start()
    await scan(CODE)
    const approve = await within(result()).findByRole('button', { name: 'Freigeben' })
    answers['/lead/scan'] = () => ({ action: 'check_in', assignment: assignment() })
    fireEvent.click(approve)
    await within(result()).findByText(/Eingecheckt um/)
    expect(sent('/lead/assignments/1/decision')).toEqual([{ approve: true }])
    const ids = sent('/lead/scan').map((body) => (body as { clientId: string }).clientId)
    expect(new Set(ids).size).toBe(2)
  })

  it('trägt eine Schicht ohne Check-in auf Wunsch nach', async () => {
    answers['/lead/scan'] = reject('not_checked_in', { assignmentId: '1' })
    await start()
    await scan(CODE)
    fireEvent.click(await within(result()).findByRole('button', { name: 'War da' }))
    await within(result()).findByText('Schichtende eingetragen.')
    expect(result().textContent).toContain('Testhelfer 1')
    expect(sent('/lead/assignments/1/attendance')).toEqual([{ type: 'check_out' }])
  })

  it('nennt die nächste Schicht, wenn die Person hier gerade nicht eingeteilt ist', async () => {
    const next = { areaName: 'Küche', startsAt: iso(300), endsAt: iso(420) }
    answers['/lead/scan'] = reject('no_matching_assignment', { next })
    await start()
    await scan(CODE)
    await within(result()).findByText(/Eingeteilt: Küche/)
  })

  it('verwirft eine gesehene Ablehnung mit dem nächsten Scan, eine nachgereichte bleibt stehen', async () => {
    answers['/lead/scan'] = reject('no_matching_assignment', {})
    await start()
    await scan(CODE)
    await within(result()).findByText('Testhelfer 1')
    await vi.waitFor(() => expect(store.get('roa-scans')).toMatchObject([{ error: {} }]))
    await scan('https://example.org')
    await vi.waitFor(() => expect(store.get('roa-scans')).toEqual([]))

    // Ohne Verbindung gescannt, danach kommt schon die nächste Person: Die Ablehnung hat noch niemand gesehen.
    answers['/lead/scan'] = () => {
      throw new ApiRequestError(0, 'network')
    }
    await scan(CODE)
    await within(result()).findByText(/Wird gesendet, sobald/)
    await scan('https://example.org')
    answers['/lead/scan'] = reject('no_matching_assignment', {})
    act(() => void window.dispatchEvent(new Event('online')))
    const alert = await screen.findByText(/Testhelfer 1, gescannt um/)
    const box = within(alert.closest('[role="alert"]') as HTMLElement)
    fireEvent.click(box.getByRole('button', { name: 'Erledigt' }))
    await vi.waitFor(() => expect(store.get('roa-scans')).toEqual([]))
  })
})
