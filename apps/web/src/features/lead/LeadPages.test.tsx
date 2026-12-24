// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../i18n'
import { ApiRequestError, get, post } from '../../api/client'
import { qk } from '../../api/queries'
import type { LeadArea, LeadAssignment, LeadShift } from '../../api/types'
import { sha256 } from '../../lib/hash'
import { LeadAreaPage, LeadIndexPage, LeadLayout, LeadScanPage } from './LeadPages'
import { useSendScans } from './scans'
import { useCamera } from './use-camera'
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
vi.mock('./use-camera', () => ({ useCamera: vi.fn() }))
vi.mock('./use-qr-reader', () => ({ useQrReader: vi.fn(() => false) }))
// Die Wartezeit nach dem Erscheinen eines Knopfs prüft SteadyButton.test.tsx.
vi.mock('./SteadyButton', async () => ({ SteadyButton: (await import('../../components/ui')).Button }))
const toast = vi.hoisted(() => vi.fn())
vi.mock('../../components/Toast', () => ({ useToast: () => toast }))

const MINUTE = 60_000
const iso = (minutes: number) => new Date(Date.now() + minutes * MINUTE).toISOString()
const code = (name: string) => `ROA1:${name.padEnd(24, '0')}`
const CODE = code('testhelfer-1')
const CODE_2 = code('testhelfer-2')

const person = (id: string, values: Partial<LeadAssignment> = {}): LeadAssignment => ({
  id,
  status: 'confirmed',
  displayName: `Testhelfer ${id}`,
  phone: '+49 000 1',
  experience: null,
  checkedInAt: null,
  checkedOutAt: null,
  checkInFrom: iso(-24 * 60),
  continuingFrom: null,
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
/** So weit geht die Uhr des Servers vor, in Minuten */
let serverAhead = 0

beforeEach(() => {
  store.clear()
  me = { id: 'ich', isOrga: false, leadAreaIds: [7] }
  area = { area: { id: 7, name: 'Bar' }, now: iso(0), toleranceMinutes: 10, shifts: [] }
  answers = {}
  serverAhead = 0
  toast.mockClear()
  vi.mocked(useCamera).mockReturnValue({ stream: null, state: 'paused', start: vi.fn() })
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
      if (path === '/lead/areas/7') return { ...area, now: iso(serverAhead) }
      throw new ApiRequestError(404, 'not_found')
    })
  vi.mocked(post)
    .mockReset()
    .mockImplementation(async (path) => answers[path]?.())
  // Wie im Browser: Wer die Sperre will, wartet, bis der davor fertig ist.
  let last: Promise<unknown> = Promise.resolve()
  const request = (_name: string, run: () => Promise<unknown>) => (last = last.then(run))
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } })
})
afterEach(async () => {
  cleanup()
  vi.useRealTimers()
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

  it('erklärt, wenn die Person keinen Bereich leitet', async () => {
    me = { id: 'ich', isOrga: false, leadAreaIds: [] }
    open('/bereich')
    await screen.findByText(/^Dir ist noch kein Bereich zugeteilt/)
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
      shift(3, 90, [person('spaeter', { checkInFrom: iso(30) })]),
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
    // Vor checkInFrom gibt es noch keinen Check-in.
    expect(buttons('spaeter')).toEqual([])
    // Wer schon gegangen ist, zählt während der Schicht nicht mehr.
    expect(screen.getByText('1 von 2 da')).toBeTruthy()

    expect(screen.queryByText('Testhelfer vorbei')).toBeNull()
    const past = screen.getByText(/^Vorbei/).closest('details') as HTMLDetailsElement
    past.open = true
    await screen.findByText('Testhelfer vorbei')
    expect(buttons('vorbei')).toEqual(['War da'])
  })

  it.each([
    ['Einchecken', {}, { type: 'check_in' }, 'Testhelfer 1 ist eingecheckt.'],
    ['Schichtende', { checkedInAt: iso(-30) }, { type: 'check_out' }, 'Schichtende für Testhelfer 1 eingetragen.'],
    ['Zurücknehmen', { checkedInAt: iso(-30) }, { type: 'check_in', undo: true }, /zurückgenommen/],
    [
      'Zurücknehmen',
      { checkedInAt: iso(-30), checkedOutAt: iso(-5) },
      { type: 'check_out', undo: true },
      /zurückgenommen/,
    ],
  ])('trägt „%s“ ein, lädt den neuen Stand und meldet das Ergebnis', async (label, values, body, message) => {
    area.shifts = [shift(1, -60, [person('1', values)])]
    open('/bereich/7')
    await screen.findByText('Testhelfer 1')
    const loads = () => vi.mocked(get).mock.calls.filter(([p]) => p === '/lead/areas/7').length
    const before = loads()
    click(`${label}: Testhelfer 1`)
    await vi.waitFor(() => expect(loads()).toBe(before + 1))
    expect(sent('/lead/assignments/1/attendance')).toEqual([body])
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringMatching(message)))
  })

  it('trägt mit „Ist gegangen“ das Ende der Schicht davor ein', async () => {
    area.shifts = [shift(1, -30, [person('1', { continuingFrom: 'davor' })])]
    open('/bereich/7')
    await screen.findByText('Fehlt? War in der Schicht davor da')
    expect(screen.getByText('0 von 2 da, 1 unbestätigt')).toBeTruthy()
    click('Ist gegangen: Testhelfer 1')
    await vi.waitFor(() => expect(sent('/lead/assignments/davor/attendance')).toEqual([{ type: 'check_out' }]))
    expect(sent('/lead/assignments/1/attendance')).toEqual([])
  })

  it('behält nach einem Eintrag den Fokus bei der Person', async () => {
    area.shifts = [shift(1, -60, [person('1')])]
    answers['/lead/assignments/1/attendance'] = () => {
      area.shifts = [shift(1, -60, [person('1', { checkedInAt: iso(0) })])]
    }
    open('/bereich/7')
    const button = await screen.findByRole('button', { name: 'Einchecken: Testhelfer 1' })
    button.focus()
    fireEvent.click(button)
    await screen.findByText(/^Da seit/)
    expect(document.activeElement).toBe(row('1'))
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
    answers['/lead/assignments/1/decision'] = () => {
      const [first, second] = area.shifts[0]?.assignments ?? []
      const status = first?.status === 'confirmed' ? 'pending_approval' : 'confirmed'
      area.shifts = [shift(1, 30, [{ ...first, status } as LeadAssignment, second as LeadAssignment])]
    }
    click('Freigeben: Testhelfer 1')
    // Die Karte bleibt stehen, sonst rückte die nächste Person unter den Finger.
    const card = (await screen.findByText('Freigegeben.')).closest('.card') as HTMLElement
    expect(within(card).getByText('Testhelfer 1')).toBeTruthy()
    expect(fold.querySelector('summary')?.textContent).toContain('1')
    click('Zurücknehmen: Testhelfer 1')
    await screen.findByRole('button', { name: 'Freigeben: Testhelfer 1' })
    expect(sent('/lead/assignments/1/decision')).toEqual([{ approve: true }, { approve: null }])

    const confirm = vi.fn(() => false)
    vi.stubGlobal('confirm', confirm)
    click('Ablehnen: Testhelfer 2')
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Testhelfer 2'))
    expect(sent('/lead/assignments/2/decision')).toEqual([])
    confirm.mockReturnValue(true)
    click('Ablehnen: Testhelfer 2')
    await vi.waitFor(() => expect(sent('/lead/assignments/2/decision')).toEqual([{ approve: false }]))
  })

  it('zeigt eine Entscheidung auch dann gleich, wenn das Nachladen scheitert', async () => {
    const open_ = (id: string) => person(id, { status: 'pending_approval' })
    area.shifts = [shift(1, 30, [open_('1'), open_('2')])]
    open('/bereich/7')
    const fold = (await screen.findByText(/^Offene Freigaben/)).closest('details') as HTMLDetailsElement
    fold.open = true
    const approve = await screen.findByRole('button', { name: 'Freigeben: Testhelfer 1' })
    vi.mocked(get)
      .mockClear()
      .mockImplementation(() => new Promise(() => undefined))
    fireEvent.click(approve)
    await screen.findByText('Freigegeben.')
    expect(get).toHaveBeenCalledWith('/lead/areas/7')
    expect(screen.getByText('1 von 2 eingeteilt')).toBeTruthy()
    click('Zurücknehmen: Testhelfer 1')
    await screen.findByRole('button', { name: 'Freigeben: Testhelfer 1' })
    vi.stubGlobal('confirm', () => true)
    click('Ablehnen: Testhelfer 2')
    await screen.findByText('Abgelehnt.')
    expect(fold.querySelector('summary')?.textContent).toContain('1')
    // Die Ablehnung entfernt die Person aus der Schicht, nicht aus der offenen Liste.
    expect(screen.getAllByText('Testhelfer 2')).toHaveLength(1)
  })

  it('zählt offene Freigaben aller Schichten, auch vergangener, und lädt nach einer fremden Entscheidung neu', async () => {
    const open_ = (id: string) => person(id, { status: 'pending_approval' })
    area.shifts = [shift(1, -300, [open_('1')]), shift(2, 30, [open_('2')]), shift(3, 300, [open_('3')])]
    answers['/lead/assignments/1/decision'] = () => {
      // Inzwischen hat sich noch jemand eingetragen.
      area.shifts = [...area.shifts.slice(1), shift(4, 500, [open_('4')])]
      throw new ApiRequestError(409, 'already_decided')
    }
    open('/bereich/7')
    const fold = (await screen.findByText(/^Offene Freigaben/)).closest('details') as HTMLDetailsElement
    expect(fold.querySelector('summary')?.textContent).toContain('3')
    fold.open = true
    fireEvent.click(await screen.findByRole('button', { name: 'Freigeben: Testhelfer 1' }))
    await screen.findByText(/^Schon entschieden, oder/)
    expect(fold.querySelector('summary')?.textContent).toContain('3')
    expect(screen.getByRole('button', { name: 'Freigeben: Testhelfer 4' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /: Testhelfer 1$/ })).toBeNull()
  })

  it('rechnet mit der Uhr des Servers und kennzeichnet einen alten Stand', async () => {
    vi.useFakeTimers({ now: Date.now(), toFake: ['Date', 'setInterval', 'clearInterval'] })
    serverAhead = 120
    area.shifts = [shift(1, 90, [person('1')])]
    open('/bereich/7')
    await screen.findByText('Fehlt')
    const heading = screen.getByRole('heading', { name: 'Jetzt' })
    expect(heading.compareDocumentPosition(row('1')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByText(/^Stand/).className).not.toContain('stale')
    const loads = () => vi.mocked(get).mock.calls.filter(([p]) => p === '/lead/areas/7').length
    const before = loads()
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    await vi.waitFor(() => expect(loads()).toBe(before + 1))

    vi.mocked(get).mockRejectedValue(new ApiRequestError(0, 'network'))
    await act(() => vi.advanceTimersByTimeAsync(4 * MINUTE))
    expect((await screen.findByText(/^Keine aktuellen Daten: Stand/)).className).toContain('stale')
  })
})

describe('Später abgelehnte Scans', () => {
  const START = iso(-120)
  const END = iso(0)
  const queued = (clientId: string, error: { code: string; details?: object } | null, values = {}) => ({
    clientId,
    accountId: 'ich',
    areaId: 7,
    qrPayload: CODE,
    qrHash: 'hash-1',
    displayName: 'Testhelfer 1',
    scannedAt: Date.now() - 5 * MINUTE,
    ...(error && { error: { ...error, at: Date.now() } }),
    ...values,
  })
  const details = { displayName: 'Testhelfer 1', assignmentId: '1', startsAt: START, endsAt: END }
  const checkedIn = { id: '1', startsAt: START, endsAt: END, checkedInAt: START, checkedOutAt: null }
  beforeEach(() => {
    answers['/lead/scan'] = () => ({ action: 'check_in', assignment: checkedIn })
  })

  it('zeigt auf der Seite eines Bereichs nur dessen Scans, in der Auswahl alle', async () => {
    me = { id: 'ich', isOrga: false, leadAreaIds: [7, 8] }
    store.set('roa-scans', [
      queued('a', { code: 'qr_unknown' }),
      queued('b', { code: 'qr_unknown' }, { areaId: 8, displayName: 'Testhelfer 2' }),
      // Diesen Bereich leitet die Person nicht mehr.
      queued('c', { code: 'forbidden' }, { areaId: 9, displayName: 'Testhelfer 3', qrPayload: '' }),
      queued('d', { code: 'qr_unknown' }, { accountId: 'andere', displayName: 'Testhelfer 4' }),
    ])
    open('/bereich/7')
    expect(await screen.findAllByText(/, gescannt um/)).toHaveLength(1)
    cleanup()
    open('/bereich')
    const alerts = await screen.findAllByRole('alert')
    expect(alerts.map((a) => a.querySelector('strong')?.textContent?.slice(0, 12))).toEqual([
      'Testhelfer 1',
      'Testhelfer 2',
      'Testhelfer 3',
    ])
    const links = alerts.map((a) => within(a).queryByRole('link')?.getAttribute('href'))
    expect(links).toEqual(['/bereich/7', '/bereich/8', undefined])
    const buttons = alerts.map((a) =>
      within(a)
        .getAllByRole('button')
        .map((b) => b.textContent),
    )
    expect(buttons).toEqual([['Noch einmal senden', 'Erledigt'], ['Noch einmal senden', 'Erledigt'], ['Erledigt']])
  })

  it('sendet einen Scan auf Wunsch genau einmal neu', async () => {
    store.set('roa-scans', [queued('a', { code: 'qr_unknown' })])
    open('/bereich/7')
    fireEvent.click(await screen.findByRole('button', { name: 'Noch einmal senden' }))
    await vi.waitFor(() => expect(store.get('roa-scans')).toEqual([]))
    expect(sent('/lead/scan')).toMatchObject([{ clientId: 'a' }])
  })

  it('trägt bei fehlendem Check-in die Schicht nach und hakt den Scan ab', async () => {
    store.set('roa-scans', [queued('a', { code: 'not_checked_in', details })])
    open('/bereich/7')
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/Für die Schicht \d\d:\d\d–\d\d:\d\d Uhr fehlt der Check-in\./)
    answers['/lead/assignments/1/attendance'] = () => {
      throw new ApiRequestError(0, 'network')
    }
    fireEvent.click(within(alert).getByRole('button', { name: 'War da' }))
    await within(alert).findByRole('alert')
    expect(store.get('roa-scans')).toHaveLength(1)
    delete answers['/lead/assignments/1/attendance']
    fireEvent.click(within(alert).getByRole('button', { name: 'War da' }))
    await vi.waitFor(() => expect(store.get('roa-scans')).toEqual([]))
    expect(sent('/lead/assignments/1/attendance').at(-1)).toEqual({ type: 'check_out' })
    expect(sent('/lead/scan')).toEqual([])
  })

  it('gibt eine fehlende Freigabe und sendet den Scan danach neu', async () => {
    store.set('roa-scans', [queued('a', { code: 'assignment_not_approved', details })])
    open('/bereich/7')
    fireEvent.click(await screen.findByRole('button', { name: 'Freigeben' }))
    await vi.waitFor(() => expect(store.get('roa-scans')).toEqual([]))
    expect(sent('/lead/assignments/1/decision')).toEqual([{ approve: true }])
    expect(sent('/lead/scan')).toMatchObject([{ clientId: 'a' }])
  })

  it('erklärt zu alte Scans und nennt den Namen, den nur der Server kennt', async () => {
    store.set('roa-scans', [
      queued('a', { code: 'validation_failed' }),
      queued('b', { code: 'no_matching_assignment', details: { displayName: 'Testhelfer 5' } }, { displayName: null }),
      queued('c', { code: 'qr_unknown' }, { displayName: null }),
    ])
    open('/bereich/7')
    const old = (await screen.findByText(/^Der Scan ist älter als einen Tag/)).closest('[role="alert"]') as HTMLElement
    // Ein neuer Versuch änderte nichts.
    expect(within(old).getAllByRole('button')).toHaveLength(1)
    expect(within(old).getByRole('button', { name: 'Erledigt' })).toBeTruthy()
    expect(screen.getByText(/^Testhelfer 5, gescannt um/)).toBeTruthy()
    expect(screen.getByText(/^Unbekannte Person, gescannt um/)).toBeTruthy()
  })

  it('erwähnt wartende Scans erst nach einem Moment', async () => {
    answers['/lead/scan'] = () => {
      throw new ApiRequestError(0, 'network')
    }
    store.set('roa-scans', [queued('a', null), queued('b', null)])
    area.shifts = [shift(1, -60, [person('1'), person('2')])]
    open('/bereich/7')
    await screen.findByText('Gescannt, wird gesendet')
    expect(screen.queryByText(/auf Verbindung/)).toBeNull()
    expect(screen.getByText('1 von 2 da')).toBeTruthy()
    expect((await screen.findByText(/2 Scans warten auf Verbindung/, {}, { timeout: 3000 })).className).toContain(
      'stale',
    )
  })
})

describe('Scanner (LH-F-82)', () => {
  /** Hält einen Code vor die Kamera. */
  const scan = (text: string) => act(async () => vi.mocked(useQrReader).mock.lastCall?.[2](text))
  const result = () => document.querySelector('.scanner-result') as HTMLElement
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
    fireEvent.click(within(result()).getByRole('button', { name: 'Zurücknehmen' }))
    await within(result()).findByText('Zurückgenommen.')
    expect(sent('/lead/assignments/1/attendance')).toEqual([{ type: 'check_out' }, { type: 'check_out', undo: true }])
    expect(within(result()).queryByRole('button')).toBeNull()
  })

  it.each([
    ['vor Beginn der Schicht', { startsAt: iso(20), checkedInAt: iso(-5) }, null, 'check_in'],
    ['nach dem Schichtende', { checkedInAt: iso(-60), checkedOutAt: iso(-5) }, null, 'check_out'],
    ['bei einem eingetragenen Schichtende', { checkedInAt: iso(-60), checkedOutAt: iso(0) }, 'check_out', 'check_out'],
  ])('bietet %s nur das Zurücknehmen an', async (_name, values, action, type) => {
    answers['/lead/scan'] = () => ({ action, assignment: assignment(values) })
    await start()
    await scan(CODE)
    const button = await within(result()).findByRole('button')
    expect(button.textContent).toBe('Zurücknehmen')
    fireEvent.click(button)
    await within(result()).findByText('Zurückgenommen.')
    expect(sent('/lead/assignments/1/attendance')).toEqual([{ type, undo: true }])
  })

  it('nennt beim Nachreichen die Zeit des Check-ins, auch wenn damit das Schichtende feststeht', async () => {
    const [checkedInAt, checkedOutAt] = ['2027-08-13T14:02:00Z', '2027-08-13T16:00:00Z']
    const times = { startsAt: '2027-08-13T14:00:00Z', endsAt: checkedOutAt, checkedInAt, checkedOutAt }
    answers['/lead/scan'] = () => ({ action: 'check_in', assignment: assignment(times) })
    await start()
    await scan(CODE)
    await within(result()).findByText('Eingecheckt um 16:02 Uhr für die Schicht 16:00–18:00 Uhr.')
    answers['/lead/scan'] = () => ({ action: 'check_out', assignment: assignment(times) })
    await scan(CODE)
    await within(result()).findByText('Schichtende um 18:00 Uhr. Schicht 16:00–18:00 Uhr geleistet.')
  })

  it('behauptet bei einem erneut gesendeten Scan nichts, was inzwischen zurückgenommen ist', async () => {
    answers['/lead/scan'] = () => ({ action: null, assignment: assignment({ checkedInAt: null }) })
    await start()
    await scan(CODE)
    await within(result()).findByText('Zurückgenommen.')
    expect(result().textContent).toContain('Testhelfer 1')
    expect(within(result()).queryByRole('button')).toBeNull()
  })

  it('zeigt, warum ein Eintrag von Hand nicht ging', async () => {
    answers['/lead/scan'] = () => ({ action: 'check_in', assignment: assignment() })
    answers['/lead/assignments/1/attendance'] = () => {
      throw new ApiRequestError(409, 'newer_entry')
    }
    await start()
    await scan(CODE)
    fireEvent.click(await within(result()).findByRole('button', { name: 'Zurücknehmen' }))
    await within(result()).findByText(/den späteren Eintrag dieser Person/)
    expect(within(result()).getByRole('button', { name: 'Zurücknehmen' })).toBeTruthy()
    expect(toast).not.toHaveBeenCalled()
  })

  it('erkennt fremde Codes und schickt sie nicht an den Server', async () => {
    await start()
    for (const text of ['https://example.org', 'ROA1:zu-kurz', `${CODE}x`]) {
      await scan(text)
      expect(result().textContent).toContain('Das ist kein QR-Code aus der Helfer-App.')
    }
    expect(sent('/lead/scan')).toEqual([])
    expect(store.get('roa-scans')).toEqual([])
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
    await screen.findByText('Gescannt, wird gesendet')
    await screen.findByText(/Ein Scan wartet auf Verbindung/, {}, { timeout: 3000 })

    answers['/lead/scan'] = () => ({ action: 'check_in', assignment: assignment() })
    act(() => void window.dispatchEvent(new Event('online')))
    await within(result()).findByText(/Eingecheckt um/)
    expect(store.get('roa-scans')).toEqual([])
    const ids = sent('/lead/scan').map((body) => (body as { clientId: string }).clientId)
    expect(new Set(ids).size).toBe(1)
  })

  const refused = { assignmentId: '1', startsAt: iso(-60), endsAt: iso(60) }

  it('bietet bei fehlender Freigabe an, sie nachzuholen, und sendet den Scan danach noch einmal', async () => {
    answers['/lead/scan'] = reject('assignment_not_approved', refused)
    await start()
    await scan(CODE)
    const approve = await within(result()).findByRole('button', { name: 'Freigeben' })
    expect(result().textContent).toMatch(/Schicht \d\d:\d\d–\d\d:\d\d Uhr ist noch nicht freigegeben/)
    answers['/lead/scan'] = () => ({ action: 'check_in', assignment: assignment() })
    fireEvent.click(approve)
    await within(result()).findByText(/Eingecheckt um/)
    expect(sent('/lead/assignments/1/decision')).toEqual([{ approve: true }])
    // Derselbe Scan, also mit der Zeit, zu der die Person da war.
    const ids = sent('/lead/scan').map((body) => (body as { clientId: string }).clientId)
    expect([ids.length, new Set(ids).size]).toEqual([2, 1])
    expect(store.get('roa-scans')).toEqual([])
  })

  it.each([
    ['', false],
    [' und die Ablehnung abgehakt', true],
  ])('checkt nach der Freigabe auch ein, wenn schon der nächste Code gescannt ist%s', async (_name, dismissed) => {
    answers['/lead/scan'] = reject('assignment_not_approved', refused)
    await start()
    await scan(CODE)
    const approve = await within(result()).findByRole('button', { name: 'Freigeben' })
    let decided = () => {}
    answers['/lead/assignments/1/decision'] = () =>
      new Promise<void>((resolve) => {
        decided = resolve
      })
    fireEvent.click(approve)
    vi.useFakeTimers({ now: Date.now() + 10_000, toFake: ['Date'] })
    const second = { id: '2', displayName: 'Testhelfer 2' }
    answers['/lead/scan'] = () => ({ action: 'check_in', assignment: assignment(second) })
    await scan(CODE_2)
    await within(result()).findByText('Testhelfer 2')
    // Inzwischen in der Liste abgehakt, weil die Freigabe schon getippt ist: Der Scan zählt trotzdem.
    if (dismissed) {
      const alert = (await screen.findByText(/^Testhelfer 1, gescannt um/)).closest('[role="alert"]') as HTMLElement
      fireEvent.click(within(alert).getByRole('button', { name: 'Erledigt' }))
      await vi.waitFor(() => expect(store.get('roa-scans')).toEqual([]))
    }
    answers['/lead/scan'] = () => ({ action: 'check_in', assignment: assignment() })
    await act(async () => decided())
    await vi.waitFor(() => expect(sent('/lead/scan')).toHaveLength(3))
    expect(sent('/lead/scan').map((body) => (body as { qrPayload: string }).qrPayload)).toEqual([CODE, CODE_2, CODE])
    expect(result().textContent).toContain('Testhelfer 2')
    await vi.waitFor(() => expect(store.get('roa-scans')).toEqual([]))
  })

  describe.each([
    ['die Freigabe', 'assignment_not_approved', 'Freigeben', 'decision'],
    ['der Eintrag', 'not_checked_in', 'War da', 'attendance'],
  ])('behält eine Ablehnung, wenn %s scheitert', (_name, reason, label, path) => {
    /** Tippt den Knopf zu einer abgelehnten Person und liefert, womit die Anfrage danach scheitert. */
    const tap = async () => {
      answers['/lead/scan'] = reject(reason, refused)
      await start()
      await scan(CODE)
      let fail = () => {}
      answers[`/lead/assignments/1/${path}`] = () =>
        new Promise<void>((_resolve, no) => {
          fail = () => no(new ApiRequestError(0, 'network'))
        })
      fireEvent.click(await within(result()).findByRole('button', { name: label }))
      vi.useFakeTimers({ now: Date.now() + 10_000, toFake: ['Date'] })
      return () => act(async () => fail())
    }
    const scanNext = async () => {
      const second = { id: '2', displayName: 'Testhelfer 2' }
      answers['/lead/scan'] = () => ({ action: 'check_in', assignment: assignment(second) })
      await scan(CODE_2)
      await within(result()).findByText('Testhelfer 2')
    }
    const expectListed = async () => {
      const alert = (await screen.findByText(/^Testhelfer 1, gescannt um/)).closest('[role="alert"]') as HTMLElement
      expect(within(alert).getByRole('button', { name: label })).toBeTruthy()
      expect(store.get('roa-scans')).toMatchObject([{ qrPayload: CODE, error: { code: reason } }])
    }

    it('nach dem nächsten Scan', async () => {
      const fail = await tap()
      await scanNext()
      // Auch vorher schon, sonst fehlte sie nach einem Neustart der App.
      await expectListed()
      expect(toast).not.toHaveBeenCalled()
      await fail()
      await expectListed()
      expect(toast.mock.calls).toEqual([
        [expect.stringContaining(`„${label}“ hat bei Testhelfer 1 nicht geklappt. Keine Verbindung zum Server.`)],
      ])
      expect(sent('/lead/scan')).toHaveLength(2)
    })

    it('vor dem nächsten Scan', async () => {
      const fail = await tap()
      await fail()
      await within(result()).findByText(/^Keine Verbindung zum Server/)
      await scanNext()
      await expectListed()
      expect(toast).not.toHaveBeenCalled()
    })

    it('vor dem Verlassen des Scanners', async () => {
      const fail = await tap()
      await fail()
      fireEvent.click(screen.getByRole('link', { name: 'Fertig' }))
      await expectListed()
    })
  })

  it.each([
    ['Freigeben', 'assignment_not_approved', 'decision', 4],
    ['War da', 'not_checked_in', 'attendance', 2],
  ])(
    'erledigt mit „%s“ auch die Ablehnung eines früheren Scans derselben Person',
    async (label, reason, path, sends) => {
      answers['/lead/scan'] = reject(reason, refused)
      answers[`/lead/assignments/1/${path}`] = () => {
        throw new ApiRequestError(0, 'network')
      }
      await start()
      await scan(CODE)
      fireEvent.click(await within(result()).findByRole('button', { name: label }))
      await within(result()).findByText(/^Keine Verbindung zum Server/)
      // Die Person zeigt ihren Code noch einmal, jetzt klappt der Knopf.
      vi.useFakeTimers({ now: Date.now() + 10_000, toFake: ['Date'] })
      await scan(CODE)
      await screen.findByText(/^Testhelfer 1, gescannt um/)
      delete answers[`/lead/assignments/1/${path}`]
      answers['/lead/scan'] = () => ({ action: null, assignment: assignment() })
      fireEvent.click(await within(result()).findByRole('button', { name: label }))
      await vi.waitFor(() => expect(store.get('roa-scans')).toEqual([]))
      expect(screen.queryByText(/^Testhelfer 1, gescannt um/)).toBeNull()
      // Nach der Freigabe zählen beide Scans, der ältere zuerst.
      const ids = sent('/lead/scan').map((body) => (body as { clientId: string }).clientId)
      expect(ids).toHaveLength(sends)
      expect(ids.slice(2)).toEqual(ids.slice(0, sends - 2))
    },
  )

  it('erledigt nach einem gescheiterten Versuch erst die nächste gelesene Ablehnung', async () => {
    answers['/lead/scan'] = reject('assignment_not_approved', refused)
    answers['/lead/assignments/1/decision'] = () => {
      throw new ApiRequestError(0, 'network')
    }
    await start()
    await scan(CODE)
    fireEvent.click(await within(result()).findByRole('button', { name: 'Freigeben' }))
    await within(result()).findByText(/^Keine Verbindung zum Server/)
    // Der zweite Versuch gelingt, aber jetzt passt keine Schicht mehr.
    answers['/lead/assignments/1/decision'] = () => undefined
    answers['/lead/scan'] = reject('no_matching_assignment', {})
    vi.useFakeTimers({ now: Date.now() + 1_000, toFake: ['Date'] })
    fireEvent.click(within(result()).getByRole('button', { name: 'Freigeben' }))
    await vi.waitFor(() =>
      expect(store.get('roa-scans')).toMatchObject([{ error: { code: 'no_matching_assignment' } }]),
    )
    vi.setSystemTime(Date.now() + 3_000)
    fireEvent.click(screen.getByRole('link', { name: 'Fertig' }))
    await vi.waitFor(() => expect(store.get('roa-scans')).toEqual([]))
  })

  it.each([
    ['Geht jetzt', null],
    ['Zurücknehmen', 'check_in'],
  ])('meldet mit Namen, wenn „%s“ erst nach dem nächsten Scan scheitert', async (label, action) => {
    answers['/lead/scan'] = () => ({ action, assignment: assignment() })
    let fail = () => {}
    answers['/lead/assignments/1/attendance'] = () =>
      new Promise<void>((_resolve, no) => {
        fail = () => no(new ApiRequestError(409, 'newer_entry'))
      })
    await start()
    await scan(CODE)
    fireEvent.click(await within(result()).findByRole('button', { name: label }))
    await scan('https://example.org')
    await act(async () => fail())
    expect(toast.mock.calls).toEqual([[expect.stringContaining(`„${label}“ hat bei Testhelfer 1 nicht geklappt. `)]])
    expect(toast.mock.calls[0]?.[0]).toContain('den späteren Eintrag dieser Person')
  })

  it('trägt eine Schicht ohne Check-in auf Wunsch nach', async () => {
    answers['/lead/scan'] = reject('not_checked_in', refused)
    await start()
    await scan(CODE)
    fireEvent.click(await within(result()).findByRole('button', { name: 'War da' }))
    await within(result()).findByText('Schichtende eingetragen.')
    expect(result().textContent).toContain('Testhelfer 1')
    expect(sent('/lead/assignments/1/attendance')).toEqual([{ type: 'check_out' }])
    await vi.waitFor(() => expect(store.get('roa-scans')).toEqual([]))
    expect(within(result()).getByRole('button', { name: 'Zurücknehmen' })).toBeTruthy()
  })

  it('verspricht kein Senden mehr, wenn ein anderer Tab den Scan schon gesendet hat', async () => {
    answers['/lead/scan'] = () => {
      throw new ApiRequestError(0, 'network')
    }
    await start()
    await scan(CODE)
    await within(result()).findByText(/Wird gesendet, sobald/)
    store.set('roa-scans', [])
    await act(async () => (await import('../../api/scan-queue')).loadScans())
    expect(result().textContent).toContain('Gesendet. Den Stand siehst du unten in der Liste.')
    expect(result().textContent).toContain('Testhelfer 1')
  })

  it('nennt die nächste Schicht, wenn die Person hier gerade nicht eingeteilt ist', async () => {
    const next = { areaName: 'Küche', startsAt: iso(300), endsAt: iso(420) }
    answers['/lead/scan'] = reject('no_matching_assignment', { next })
    await start()
    await scan(CODE)
    await within(result()).findByText(/Eingeteilt: Küche/)
  })

  it('verwirft eine Ablehnung mit dem nächsten Scan nur, wenn sie 3 Sekunden zu sehen war', async () => {
    vi.useFakeTimers({ now: Date.now(), toFake: ['Date'] })
    answers['/lead/scan'] = reject('no_matching_assignment', {})
    await start()
    const refuse = async () => {
      await scan(CODE)
      await vi.waitFor(() => expect(store.get('roa-scans')).toMatchObject([{ error: {} }]))
      expect(within(result()).getByText('Testhelfer 1')).toBeTruthy()
      // Der Scanner zeigt sie selbst an, nicht noch einmal in der Liste.
      expect(screen.queryByText(/gescannt um/)).toBeNull()
    }
    const dismiss = async () => {
      const alert = await screen.findByText(/Testhelfer 1, gescannt um/)
      const box = within(alert.closest('[role="alert"]') as HTMLElement)
      fireEvent.click(box.getByRole('button', { name: 'Erledigt' }))
      await vi.waitFor(() => expect(store.get('roa-scans')).toEqual([]))
    }
    const next = async () => {
      const second = { id: '2', displayName: 'Testhelfer 2' }
      answers['/lead/scan'] = () => ({ action: 'check_in', assignment: assignment(second) })
      await scan(CODE_2)
      await within(result()).findByText('Testhelfer 2')
      answers['/lead/scan'] = reject('no_matching_assignment', {})
    }
    await refuse()
    vi.setSystemTime(Date.now() + 3_000)
    await next()
    await vi.waitFor(() => expect(store.get('roa-scans')).toEqual([]))

    await refuse()
    vi.setSystemTime(Date.now() + 2_900)
    await next()
    await dismiss()

    // Ein Plakat oder Etikett im Bild ist kein nächster Scan.
    await refuse()
    vi.setSystemTime(Date.now() + 10_000)
    await scan('https://example.org')
    await dismiss()

    // Auch das Verlassen des Scanners erledigt eine gelesene Ablehnung.
    await refuse()
    vi.setSystemTime(Date.now() + 3_000)
    fireEvent.click(screen.getByRole('link', { name: 'Fertig' }))
    await vi.waitFor(() => expect(store.get('roa-scans')).toEqual([]))
  })

  it('zeigt eine nachgereichte Ablehnung, die noch niemand gesehen hat, in der Liste', async () => {
    answers['/lead/scan'] = () => {
      throw new ApiRequestError(0, 'network')
    }
    await start()
    await scan(CODE)
    await within(result()).findByText(/Wird gesendet, sobald/)
    await scan('https://example.org')
    answers['/lead/scan'] = reject('no_matching_assignment', {})
    act(() => void window.dispatchEvent(new Event('online')))
    await screen.findByText(/Testhelfer 1, gescannt um/)
  })

  it('zeigt nur bei laufender Kamera, was zu tun ist, sonst ihren Stand', async () => {
    await start()
    expect(screen.queryByText(/^Halte den QR-Code/)).toBeNull()
    const state = screen.getByText('Die Kamera ist angehalten.')
    expect(state.closest('[role="status"]')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Weiter scannen' })).toBeTruthy()
    cleanup()
    HTMLMediaElement.prototype.play = async () => undefined
    vi.mocked(useCamera).mockReturnValue({ stream: { id: 's' } as MediaStream, state: 'starting', start: vi.fn() })
    vi.mocked(useQrReader).mockReturnValue(true)
    await start()
    expect(screen.getByText(/^Zum Scannen fehlt noch/).closest('[role="status"]')).toBeTruthy()
    // Solange nichts gelesen wird, fordert die App auch nicht dazu auf.
    expect(screen.queryByText(/^Halte den QR-Code/)).toBeNull()
    cleanup()
    vi.mocked(useQrReader).mockReturnValue(false)
    await start()
    expect(screen.getByText(/^Halte den QR-Code/)).toBeTruthy()
    expect(screen.queryByText(/^Zum Scannen fehlt noch/)).toBeNull()
  })
})
