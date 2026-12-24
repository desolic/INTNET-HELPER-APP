import { type ComponentProps, useEffect, useRef } from 'react'
import { Button } from '../../components/ui'

const STEADY_MS = 600

/**
 * Knopf, der erst reagiert, wenn er kurz zu sehen war. Nach einem Eintrag oder dem nächsten Scan erscheint an derselben
 * Stelle oft ein anderer Knopf, auch zu einer anderen Person. Wer da gerade tippt, meinte noch den vorigen.
 * Wechselt nur Beschriftung oder Wirkung, braucht der Knopf einen neuen `key`.
 */
export function SteadyButton({ onClick, ...rest }: ComponentProps<typeof Button>) {
  const shownAt = useRef(Number.POSITIVE_INFINITY)
  useEffect(() => {
    shownAt.current = performance.now()
  }, [])
  return (
    <Button
      {...rest}
      onClick={(event) => {
        if (performance.now() - shownAt.current >= STEADY_MS) onClick?.(event)
      }}
    />
  )
}
