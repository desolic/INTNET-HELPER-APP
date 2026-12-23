// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createBrowserRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { post } from '../../api/client'
import '../../i18n'
import { LoginPage } from './LoginPage'

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  post: vi.fn(async () => ({ user: { id: '1' } })),
}))

afterEach(cleanup)

describe('Rücksprungziel nach dem Anmelden', () => {
  // Bei „/.//host“ stimmt die Origin, erst der Pfad „//host“ führt nach außen. React Router lehnt ihn mit einem Fehler
  // ab, und die Person bliebe trotz gelungener Anmeldung ohne Meldung auf dem Formular.
  it.each([
    ['/helfer/profil', '/helfer/profil'],
    ['/\\example.org/fremd', '/helfer'],
    ['/.//example.org/fremd', '/helfer'],
    ['/helfer/..//example.org/fremd', '/helfer'],
  ])('%s führt nach %s', async (next, expected) => {
    window.history.replaceState(null, '', `/anmelden?next=${encodeURIComponent(next)}`)
    const router = createBrowserRouter([
      { path: '/anmelden', element: <LoginPage /> },
      { path: '*', element: <p>Zielseite</p> },
    ])
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )
    fireEvent.change(screen.getByLabelText('E-Mail-Adresse'), { target: { value: 'helfer1@example.org' } })
    fireEvent.change(screen.getByLabelText('Passwort'), { target: { value: 'e2e-passwort-123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }))

    await screen.findByText('Zielseite')
    expect(window.location.pathname).toBe(expected)
    expect(post).toHaveBeenLastCalledWith('/auth/login', {
      email: 'helfer1@example.org',
      password: 'e2e-passwort-123',
    })
    router.dispose()
  })
})
