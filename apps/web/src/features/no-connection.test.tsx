// @vitest-environment jsdom
import { onlineManager, type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen } from '@testing-library/react'
import type { ComponentType } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError, get } from '../api/client'
import { createQueryClient } from '../api/query-client'
import { ToastProvider } from '../components/Toast'
import '../i18n'
import { RegisterPage } from './auth/RegisterPage'
import { MyShiftsPage } from './helper/MyShiftsPage'
import { QrPage } from './helper/QrPage'
import { ShiftPlanPage } from './helper/ShiftPlanPage'
import { HomePage } from './visitor/HomePage'

vi.mock('../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/client')>()),
  get: vi.fn(),
}))

const ANSWERS: Record<string, unknown> = {
  '/auth/me': { user: { id: '1', leadAreaIds: [] } },
  '/festival/current': { festival: null },
  '/festival/areas': { areas: [{ id: 1, name: 'Bar' }] },
  '/me/shifts': { assignments: [] },
  '/shifts': { shifts: [] },
  '/me/qr': { payload: 'code' },
}
let reachable = false

beforeEach(() => {
  reachable = false
  vi.mocked(get)
    .mockReset()
    .mockImplementation(async (path) => {
      if (!reachable) throw new ApiRequestError(0, 'network')
      return ANSWERS[path]
    })
})
afterEach(() => {
  cleanup()
  onlineManager.setOnline(true)
})

function open(Page: ComponentType, qc: QueryClient) {
  render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter>
          <Page />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  )
}

describe('Seite ohne geladene Daten und ohne Verbindung', () => {
  /** Seite und woran man erkennt, dass sie geladen ist */
  const PAGES: [string, ComponentType, () => HTMLElement | null][] = [
    ['Startseite', HomePage, () => screen.queryByText('Die Infos zum nächsten Festival folgen.')],
    ['Meine Schichten', MyShiftsPage, () => screen.queryByText('Du bist noch in keiner Schicht eingetragen.')],
    ['Schichtplan', ShiftPlanPage, () => screen.queryByRole('heading', { name: 'Schichtplan' })],
    ['Registrierung', RegisterPage, () => screen.queryByRole('checkbox', { name: 'Bar' })],
    ['Mein QR-Code', QrPage, () => screen.queryByRole('img', { name: 'Mein QR-Code' })],
  ]

  it.each(PAGES)(
    '%s: sagt offline, dass die Verbindung fehlt, und lädt danach von selbst',
    async (_name, Page, loaded) => {
      onlineManager.setOnline(false)
      open(Page, createQueryClient())
      await screen.findByText(/Sobald du wieder online bist/, {}, { timeout: 3000 })
      expect(loaded()).toBeNull()
      reachable = true
      act(() => onlineManager.setOnline(true))
      await vi.waitFor(() => expect(loaded()).not.toBeNull(), { timeout: 3000 })
      expect(screen.queryByText(/Keine Verbindung/)).toBeNull()
    },
  )

  it.each(PAGES)('%s: meldet einen nicht erreichbaren Server und lädt auf Wunsch neu', async (_name, Page, loaded) => {
    const qc = createQueryClient()
    qc.setDefaultOptions({ queries: { ...qc.getDefaultOptions().queries, retry: false } })
    open(Page, qc)
    await screen.findByText(/Keine Verbindung zum Server/)
    expect(loaded()).toBeNull()
    reachable = true
    act(() => screen.getByRole('button', { name: 'Erneut versuchen' }).click())
    await vi.waitFor(() => expect(loaded()).not.toBeNull())
    expect(screen.queryByText(/Keine Verbindung/)).toBeNull()
  })
})
