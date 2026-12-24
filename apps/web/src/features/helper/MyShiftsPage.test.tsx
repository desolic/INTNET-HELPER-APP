// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import '../../i18n'
import { qk } from '../../api/queries'
import { MyShiftsPage } from './MyShiftsPage'

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  get: () => new Promise(() => undefined),
}))
vi.mock('idb-keyval', () => ({ del: vi.fn(), update: vi.fn() }))
afterEach(cleanup)

it('zeigt eine laufende Schicht als geleistet, sobald das Schichtende eingetragen ist (LH-F-40)', () => {
  const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString()
  const assignment = (id: string, areaName: string, checkedOutAt: string | null) => ({
    id,
    status: 'confirmed',
    checkedInAt: at(-110),
    checkedOutAt,
    shift: { id: 1, areaName, title: null, kind: 'regular', startsAt: at(-110), endsAt: at(10) },
  })
  const qc = new QueryClient()
  qc.setQueryData(qk.me, { id: '1', leadAreaIds: [] })
  qc.setQueryData(qk.myShifts, [assignment('a', 'Bar', null), assignment('b', 'Küche', at(-1))])
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <MyShiftsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  const card = (area: string) => screen.getByText(area).closest('.card')?.textContent
  expect(card('Bar')).toContain('Eingetragen')
  expect(card('Bar')).not.toContain('Schicht geleistet')
  expect(card('Küche')).toContain('Schicht geleistet')
  expect(card('Küche')).not.toContain('Eingetragen')
})
