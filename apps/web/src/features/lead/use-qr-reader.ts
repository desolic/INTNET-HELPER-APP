import { type RefObject, useEffect, useEffectEvent, useState } from 'react'
import { loadQrReader, readQr } from '../../lib/qr-reader'

/** Pause zwischen zwei Bildern. Kürzer kostet nur Akku. */
const PAUSE_MS = 100
/** Derselbe Code zählt erst wieder, wenn er so lange nicht im Bild war. */
const GONE_MS = 2_000
const RELOAD_MS = 3_000

/**
 * Liest QR-Codes aus dem laufenden Kamerabild. Hält jemand sein Handy länger hin, zählt das nur einmal. `true` heißt, dass
 * der Decoder fehlt, weil er ohne Verbindung nicht geladen werden konnte.
 */
export function useQrReader(
  video: RefObject<HTMLVideoElement | null>,
  stream: MediaStream | null,
  onCode: (text: string) => void,
): boolean {
  const [missing, setMissing] = useState(false)
  const report = useEffectEvent(onCode)
  useEffect(() => {
    if (!stream) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let active = true
    let last = { text: '', at: 0 }
    const canvas = document.createElement('canvas')

    const read = async () => {
      // Ein einzelnes unlesbares Bild ist kein Fehler, das nächste kommt gleich.
      const text = video.current && (await readQr(video.current, canvas).catch(() => null))
      if (!active) return
      if (text) {
        const isNew = text !== last.text || Date.now() - last.at > GONE_MS
        last = { text, at: Date.now() }
        if (isNew) report(text)
      }
      timer = setTimeout(read, PAUSE_MS)
    }
    const load = async () => {
      const loaded = await loadQrReader().then(
        () => true,
        () => false,
      )
      if (!active) return
      setMissing(!loaded)
      if (loaded) await read()
      else timer = setTimeout(load, RELOAD_MS)
    }
    void load()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [video, stream])
  return missing
}
