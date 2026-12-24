// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SteadyButton } from './SteadyButton'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('nimmt ein Tippen erst an, wenn der Knopf 600 ms zu sehen war', () => {
  const onClick = vi.fn()
  const show = (person: string) => (
    <SteadyButton key={person} onClick={() => onClick(person)}>
      Geht jetzt
    </SteadyButton>
  )
  const { rerender } = render(show('a'))
  const tap = () => fireEvent.click(screen.getByRole('button'))
  vi.advanceTimersByTime(599)
  tap()
  expect(onClick).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  tap()
  expect(onClick.mock.calls).toEqual([['a']])
  // Unter dem Finger erscheint der Knopf zur nächsten Person.
  rerender(show('b'))
  tap()
  expect(onClick).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(600)
  tap()
  expect(onClick.mock.calls).toEqual([['a'], ['b']])
})
