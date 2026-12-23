// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { qk } from '../../api/queries'
import '../../i18n'
import { HomePage } from './HomePage'

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  get: vi.fn(() => new Promise(() => undefined)),
}))

afterEach(cleanup)

/** Zeigt die Startseite mit gespeicherten Schichten, angemeldet oder nicht. */
function open(me: { id: string; leadAreaIds: number[] } | null) {
  const qc = new QueryClient()
  qc.setQueryData(qk.me, me)
  qc.setQueryData(qk.festival, null)
  const startsAt = new Date(Date.now() + 60 * 60_000).toISOString()
  const endsAt = new Date(Date.now() + 3 * 60 * 60_000).toISOString()
  qc.setQueryData(qk.myShifts, [{ id: 'a1', shift: { startsAt, endsAt, areaName: 'Hauptbar' } }])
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
