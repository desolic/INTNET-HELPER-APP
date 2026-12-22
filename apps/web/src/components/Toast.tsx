import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react'

const ToastContext = createContext<(message: string) => void>(() => {})

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null)
  const show = useCallback((m: string) => setMessage(m), [])
  useEffect(() => {
    if (!message) return
    const id = setTimeout(() => setMessage(null), 3500)
    return () => clearTimeout(id)
  }, [message])
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div aria-live="polite" aria-atomic="true">
        {message && <div className="toast">{message}</div>}
      </div>
    </ToastContext.Provider>
  )
}

/** Kurze Rückmeldung am unteren Rand, z. B. „Eingetragen“. */
export const useToast = () => useContext(ToastContext)
