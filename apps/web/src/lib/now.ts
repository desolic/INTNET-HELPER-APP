import { useEffect, useState } from 'react'

/** Aktuelle Zeit in Millisekunden. Die Komponente baut sich regelmäßig neu auf, damit Angaben wie „fehlt“ stimmen. */
export function useNow(intervalMs = 15_000): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])
  return now
}
