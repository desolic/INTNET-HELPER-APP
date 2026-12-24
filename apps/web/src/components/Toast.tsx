import { createContext, type ReactNode, useCallback, useContext, useRef, useState } from 'react'

/** Mindestens 3,5 Sekunden, lange Meldungen länger, damit Zeit zum Lesen bleibt. */
const duration = (message: string) => Math.max(3500, message.length * 70)

const ToastContext = createContext<(message: string) => void>(() => {})

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<{ id: number; message: string }[]>([])
  const nextId = useRef(0)
  // Mehrere Meldungen stehen untereinander: Ein Fehler ist vielleicht nur hier zu sehen, keine darf ihn verdrängen.
  const show = useCallback((message: string) => {
    const id = nextId.current++
    setToasts((list) => [...list.filter((toast) => toast.message !== message), { id, message }])
    setTimeout(() => setToasts((list) => list.filter((toast) => toast.id !== id)), duration(message))
  }, [])
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map(({ id, message }) => (
          <div key={id} className="toast">
            {message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

/** Kurze Rückmeldung am unteren Rand, z. B. „Eingetragen“. */
export const useToast = () => useContext(ToastContext)
