// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { qk } from '../../api/queries'
import '../../i18n'
import { HomePage } from './HomePage'

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  get: vi.fn(() => new Promise(() => undefined)),
}))

const { useScanState } = vi.hoisted(() => ({ useScanState: vi.fn() }))
vi.mock('../../api/scan-queue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/scan-queue')>()),
  useScanState,
}))

beforeEach(() => void useScanState.mockReturnValue({ scans: [], answers: {} }))
afterEach(cleanup)

/** Zeigt die Startseite mit gespeicherten Schichten, angemeldet oder nicht. */
function open(me: { id: string; leadAreaIds: number[] } | null, checkedOutAt: string | null = null) {
  const qc = new QueryClient()
  qc.setQueryData(qk.me, me)
  qc.setQueryData(qk.festival, null)
  const startsAt = new Date(Date.now() + 60 * 60_000).toISOString()
  const endsAt = new Date(Date.now() + 3 * 60 * 60_000).toISOString()
  qc.setQueryData(qk.myShifts, [{ id: 'a1', checkedOutAt, shift: { startsAt, endsAt, areaName: 'Hauptbar' } }])
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Nächste Schicht auf der Startseite', () => {
  it('erscheint mit angemeldetem Konto', () => {
    open({ id: '1', leadAreaIds: [] })
    expect(screen.queryByText('Deine nächste Schicht')).not.toBeNull()
  })

  it('erscheint nicht mehr, wenn das Schichtende schon eingetragen ist', () => {
    open({ id: '1', leadAreaIds: [] }, new Date().toISOString())
    expect(screen.queryByText('Deine nächste Schicht')).toBeNull()
  })

  it('erscheint ohne Anmeldung nicht, auch wenn noch Schichten gespeichert sind', () => {
    open(null)
    expect(screen.queryByText('Deine nächste Schicht')).toBeNull()
    expect(screen.queryByText('Mithelfen?')).not.toBeNull()
  })
})

describe('Karte für Bereichsleitungen auf der Startseite', () => {
  const link = (name: string) => screen.queryByRole('link', { name })?.getAttribute('href')

  it('führt mit einem Bereich direkt zum Scanner', () => {
    open({ id: '1', leadAreaIds: [7] })
    expect(link('QR-Code scannen')).toBe('/bereich/7/scannen')
    expect(link('Übersicht')).toBe('/bereich')
  })

  it('führt mit mehreren Bereichen zur Auswahl', () => {
    open({ id: '1', leadAreaIds: [7, 8] })
    expect(link('QR-Code scannen')).toBeUndefined()
    expect(link('Übersicht')).toBe('/bereich')
  })

  it('fehlt für Helfer', () => {
    open({ id: '1', leadAreaIds: [] })
    expect(link('Übersicht')).toBeUndefined()
  })
})

it('zeigt abgelehnte Scans auch, wenn die Person keinen Bereich mehr leitet', () => {
  const scan = { clientId: 'a', areaId: 7, qrPayload: '', displayName: 'Testhelfer 1', scannedAt: Date.now() }
  const error = { code: 'forbidden', at: Date.now() }
  useScanState.mockReturnValue({ scans: [{ ...scan, accountId: '1', error }], answers: {} })
  open({ id: '1', leadAreaIds: [] })
  expect(screen.getByRole('alert').textContent).toContain('Testhelfer 1, gescannt um')
  cleanup()
  open(null)
  expect(screen.queryByRole('alert')).toBeNull()
})
