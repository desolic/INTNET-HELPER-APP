// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import '../../i18n'
import { post } from '../../api/client'
import { qk } from '../../api/queries'
import { forgetScans, queueScan } from '../../api/scan-queue'
import { RejectedScans } from './RejectedScans'

vi.mock('idb-keyval', () => ({ del: vi.fn(), update: vi.fn(async () => undefined) }))
vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  post: vi.fn(async () => undefined),
}))

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(post).mockClear()
})
afterEach(() => {
  cleanup()
  forgetScans('ich')
  vi.useRealTimers()
})

/** Zeigt je Scan aus `people` eine Ablehnung und tippt auf den Knopf `label` der oberen Meldung. */
async function setup(label: string, code: string, people = ['Testhelfer 1', 'Testhelfer 2']) {
  const qc = new QueryClient()
  qc.setQueryData(qk.me, { id: 'ich', isOrga: false, leadAreaIds: [7] })
  const ids = { accountId: 'ich', areaId: 7, qrPayload: 'x', qrHash: 'x' }
  for (const [index, name] of people.entries()) {
    const times = { startsAt: '2027-08-13T14:00:00Z', endsAt: '2027-08-13T16:00:00Z' }
    const error = { code, details: { assignmentId: name.slice(-1), ...times }, at: Date.now() }
    await queueScan({ ...ids, clientId: `scan-${index}`, displayName: name, scannedAt: Date.now(), error })
  }
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <RejectedScans areaId={7} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return {
    names: () => screen.queryAllByText(/, gescannt um/).map((e) => e.textContent?.slice(0, 12)),
    tapFirst: () => act(async () => void fireEvent.click(screen.getAllByText(label)[0] as HTMLElement)),
  }
}

it.each([
  ['Erledigt', 'qr_unknown', []],
  ['Noch einmal senden', 'qr_unknown', []],
  ['Freigeben', 'assignment_not_approved', ['/lead/assignments/1/decision', '/lead/assignments/2/decision']],
  ['War da', 'not_checked_in', ['/lead/assignments/1/attendance', '/lead/assignments/2/attendance']],
])('„%s“ wirkt bei doppeltem Tippen nur einmal, auch wenn die nächste Meldung aufrückt', async (label, code, paths) => {
  const { names, tapFirst } = await setup(label, code)
  vi.advanceTimersByTime(600)
  await tapFirst()
  expect(names()).toEqual(['Testhelfer 2'])
  vi.advanceTimersByTime(250)
  await tapFirst()
  expect(names()).toEqual(['Testhelfer 2'])
  vi.advanceTimersByTime(600)
  await tapFirst()
  expect(names()).toEqual([])
  expect(vi.mocked(post).mock.calls.map(([path]) => path)).toEqual(paths)
})

it.each([
  ['Erledigt', ['Testhelfer 1', 'Testhelfer 2']],
  ['Freigeben', ['Testhelfer 2']],
  ['War da', ['Testhelfer 2']],
])('„%s“ lässt danach %j stehen, wenn eine Person zweimal gescannt wurde', async (label, left) => {
  const code = label === 'War da' ? 'not_checked_in' : 'assignment_not_approved'
  const { names, tapFirst } = await setup(label, code, ['Testhelfer 1', 'Testhelfer 1', 'Testhelfer 2'])
  vi.advanceTimersByTime(600)
  await tapFirst()
  expect(names()).toEqual(left)
})
