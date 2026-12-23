import { useSyncExternalStore } from 'react'

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

/** Läuft die App als installierte Web-App (vom Home-Bildschirm gestartet)? */
export function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

export function isIos(): boolean {
  const ua = navigator.userAgent
  // iPadOS meldet sich als Mac, hat aber Touch.
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1)
}

let promptEvent: BeforeInstallPromptEvent | null = null
const listeners = new Set<() => void>()

function setPromptEvent(event: BeforeInstallPromptEvent | null): void {
  promptEvent = event
  for (const notify of listeners) notify()
}

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => {
    listeners.delete(notify)
  }
}

/**
 * Merkt sich das beforeinstallprompt-Ereignis ab dem Laden der App. Chrome löst es oft schon auf der Startseite oder
 * bei der Anmeldung aus und beim Seitenwechsel innerhalb der App nicht noch einmal. Den eigenen Hinweis von Chrome
 * unterdrückt die App nur für Angemeldete: Nur sie sehen stattdessen den Hinweis im Helferbereich.
 */
export function watchInstallPrompt(isLoggedIn: () => boolean): void {
  window.addEventListener('beforeinstallprompt', (e) => {
    if (isLoggedIn()) e.preventDefault()
    setPromptEvent(e as BeforeInstallPromptEvent)
  })
  window.addEventListener('appinstalled', () => setPromptEvent(null))
}

/** Installationshinweis: auf iOS als Anleitung, auf Android/Chrome über das beforeinstallprompt-Ereignis. */
export function useInstallPrompt() {
  const event = useSyncExternalStore(subscribe, () => promptEvent)
  return {
    canPrompt: event !== null,
    prompt: async () => {
      if (!event) return
      // Jedes Ereignis gilt nur einmal, auch wenn der Browser die Abfrage ablehnt.
      await event.prompt().catch(() => undefined)
      setPromptEvent(null)
    },
  }
}
