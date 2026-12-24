// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import '../i18n'
import { usePreparedScanner, useSendScans } from '../features/lead/scans'
import { Layout } from './Layout'

vi.mock('../features/lead/scans', () => ({ usePreparedScanner: vi.fn(), useSendScans: vi.fn() }))
vi.mock('../pwa/push', () => ({ usePushStateReport: vi.fn() }))
vi.mock('../pwa/register', () => ({ useServiceWorker: () => ({ updateReady: false, applyUpdate: vi.fn() }) }))
vi.mock('../api/client', () => ({ get: () => new Promise(() => undefined) }))

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function open(path: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Layout />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return screen.getAllByRole('link').flatMap((a) => (a.className === 'active' ? [a.textContent] : []))
}

it('sendet wartende Scans und bereitet das Scannen vor, egal welche Seite offen ist', () => {
  open('/programm')
  expect(useSendScans).toHaveBeenCalled()
  expect(usePreparedScanner).toHaveBeenCalled()
})

it('hebt in der Navigation die Seite hervor, bei der Bereichsleitung „Helfer“', () => {
  expect(open('/programm')).toEqual(['Programm'])
  cleanup()
  expect(open('/bereich/7')).toEqual(['Helfer'])
})
