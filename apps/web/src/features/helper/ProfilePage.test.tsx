// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createMemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { del, get, patch } from '../../api/client'
import { qk } from '../../api/queries'
import type { Me } from '../../api/types'
import { ToastProvider } from '../../components/Toast'
import '../../i18n'
import { HelperLayout } from './HelperLayout'
import { ProfilePage } from './ProfilePage'

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  get: vi.fn(),
  patch: vi.fn(),
  del: vi.fn(),
}))
vi.mock('idb-keyval', () => ({ del: vi.fn(async () => undefined) }))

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

/** Konto auf dem Server */
let account: Me | null = ME

beforeEach(() => {
  account = ME
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.mocked(get)
    .mockReset()
    .mockImplementation(async (path) => {
      const answers: Record<string, unknown> = {
        '/auth/me': { user: account },
        '/push/key': { publicKey: null },
        '/festival/current': { festival: null },
        '/festival/areas': { areas: [] },
        '/me/preferences': { areaIds: [] },
        '/me/availability': { slots: [] },
      }
      return answers[path]
    })
  vi.mocked(patch)
    .mockReset()
    .mockImplementation(async (_path, body) => {
      account = { ...(account as Me), ...(body as Partial<Me>) }
      return { user: account }
    })
  vi.mocked(del).mockReset()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** Öffnet das Profil. `cached` ist der Stand aus dem Offline-Speicher. */
function open(cached: Me) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  qc.setQueryData(qk.me, cached)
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
