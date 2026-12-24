import { useCallback, useEffect, useRef, useState } from 'react'

/** Stand, solange es keinen Stream gibt. paused: angehalten, weil die App im Hintergrund war oder die Kamera ausfiel */
export type CameraState = 'starting' | 'paused' | 'denied' | 'missing' | 'failed'

/**
 * Bis hierhin startet die Kamera beim Zurückkehren von selbst. iOS fragt nach einer Minute ohne Aufnahme neu nach der
 * Erlaubnis, wenn der Start nicht von einem Tippen kommt (WebKit-Bug 215884).
 */
const RESUME_MS = 45_000

function errorState(err: unknown): CameraState {
  const name = err instanceof DOMException ? err.name : ''
  if (name === 'NotAllowedError') return 'denied'
  return name === 'NotFoundError' || name === 'OverconstrainedError' ? 'missing' : 'failed'
}

/**
 * Rückkamera, solange die Komponente angezeigt wird und die App sichtbar ist. Im Hintergrund wird sie freigegeben: iOS
 * schaltet sie dort ohnehin stumm. Jeder Start liefert einen neuen Stream, für den die Seite auch ein neues
 * Video-Element braucht: Bekommt ein vorhandenes einen anderen Stream, zeigt iOS 27 das Bild verkleinert (WebKit-Bug
 * 331794).
 */
export function useCamera() {
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [state, setState] = useState<CameraState>('starting')
  const current = useRef<{ stream?: MediaStream; wakeLock?: WakeLockSentinel }>({})

  const stop = useCallback(() => {
    const { stream, wakeLock } = current.current
    // Ein neues Objekt macht zugleich einen noch laufenden Start ungültig.
    current.current = {}
    for (const track of stream?.getTracks() ?? []) track.stop()
    void wakeLock?.release()
    setStream(null)
  }, [])

  const start = useCallback(async () => {
    stop()
    const run = current.current
    setState('starting')
    // Fehlt ohne sichere Verbindung und im Blockierungsmodus des iPhones.
    if (!navigator.mediaDevices) return setState('missing')
    try {
      const next = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      })
      // Inzwischen verlassen oder neu gestartet: Ohne das Stoppen bliebe die Kamera an.
      if (run !== current.current) {
        for (const track of next.getTracks()) track.stop()
        return
      }
      run.stream = next
      next.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (run !== current.current) return
        stop()
        setState('paused')
      })
      setStream(next)
    } catch (err) {
      if (run === current.current) setState(errorState(err))
      return
    }
    // Der Bildschirm soll beim Scannen anbleiben. Nicht überall verfügbar, deshalb ohne Meldung.
    const wakeLock = await navigator.wakeLock?.request('screen').catch(() => undefined)
    if (run === current.current) run.wakeLock = wakeLock
    else void wakeLock?.release()
  }, [stop])

  useEffect(() => {
    void start()
    let hiddenAt = 0
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now()
        stop()
        setState('paused')
      } else if (Date.now() - hiddenAt < RESUME_MS) void start()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      stop()
    }
  }, [start, stop])

  return { stream, state, start }
}
