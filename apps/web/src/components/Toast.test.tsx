// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ToastProvider, useToast } from './Toast'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function Trigger({ message }: { message: string }) {
  const toast = useToast()
  return (
    <button type="button" onClick={() => toast(message)}>
      zeigen
    </button>
  )
}

function show(...messages: string[]) {
  render(
    <ToastProvider>
      {messages.map((m) => (
        <Trigger key={m} message={m} />
      ))}
    </ToastProvider>,
  )
  return (index: number) => fireEvent.click(screen.getAllByRole('button')[index] as HTMLElement)
}
const shown = () => [...document.querySelectorAll('.toast')].map((e) => e.textContent)

it.each([
  ['kurze', 'Eingetragen.', 3_500],
  ['lange', 'x'.repeat(120), 8_400],
])('zeigt eine %s Meldung lange genug zum Lesen', (_name, message, ms) => {
  const tap = show(message)
  tap(0)
  act(() => void vi.advanceTimersByTime(ms - 1))
  expect(shown()).toEqual([message])
  act(() => void vi.advanceTimersByTime(1))
  expect(shown()).toEqual([])
})

it('zeigt mehrere Meldungen untereinander, jede so lange wie allein', () => {
  const error = 'x'.repeat(120)
  const tap = show(error, 'Eingetragen.')
  tap(0)
  act(() => void vi.advanceTimersByTime(1_000))
  tap(1)
  expect(shown()).toEqual([error, 'Eingetragen.'])
  act(() => void vi.advanceTimersByTime(3_500))
  expect(shown()).toEqual([error])
  act(() => void vi.advanceTimersByTime(3_900))
  expect(shown()).toEqual([])
})

it('zeigt dieselbe Meldung nur einmal und nach jedem Mal wieder die volle Zeit', () => {
  const tap = show('Gespeichert.')
  tap(0)
  act(() => void vi.advanceTimersByTime(3_000))
  tap(0)
  expect(shown()).toEqual(['Gespeichert.'])
  act(() => void vi.advanceTimersByTime(3_499))
  expect(shown()).toEqual(['Gespeichert.'])
  act(() => void vi.advanceTimersByTime(1))
  expect(shown()).toEqual([])
})
