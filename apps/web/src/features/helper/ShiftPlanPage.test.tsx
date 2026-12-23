// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import '../../i18n'
import { qk } from '../../api/queries'
import type { Shift } from '../../api/types'
import { ToastProvider } from '../../components/Toast'
import { ShiftPlanPage } from './ShiftPlanPage'

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  get: () => new Promise(() => undefined),
}))
vi.mock('idb-keyval', () => ({ del: vi.fn(), update: vi.fn() }))
afterEach(cleanup)

/** Zweistündige Schicht, die in `hours` Stunden beginnt */
const shift = (title: string, hours: number, myStatus: Shift['myStatus'] = null) =>
  ({
    id: hours,
    title,
    areaId: 1,
    areaName: 'Bar',
    kind: 'regular',
    startsAt: new Date(Date.now() + hours * 3_600_000).toISOString(),
    endsAt: new Date(Date.now() + (hours + 2) * 3_600_000).toISOString(),
    capacity: 5,
    taken: 1,
    free: 4,
    myStatus,
  }) as Shift

it('zeigt im Schichtplan nur Schichten, in die man sich noch eintragen kann, und die eigene laufende', () => {
  const qc = new QueryClient()
  qc.setQueryData(qk.me, { id: '1', leadAreaIds: [] })
  qc.setQueryData(qk.shifts, [
    shift('Vorbei', -4, 'confirmed'),
    shift('Läuft', -1.5),
    shift('Eigene', -1, 'confirmed'),
    shift('Kommt', 1),
  ])
  render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter>
          <ShiftPlanPage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  )
  expect(screen.queryByText(/Vorbei|Läuft/)).toBeNull()
  expect(screen.getByText(/Eigene/)).toBeTruthy()
  expect(screen.getByText(/Kommt/)).toBeTruthy()
  expect(screen.getAllByRole('button', { name: 'Eintragen' })).toHaveLength(1)
})
