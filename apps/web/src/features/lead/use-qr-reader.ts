import { HELPER_QR_PATTERN } from '@roa/shared'
import { type RefObject, useEffect, useEffectEvent, useState } from 'react'
import { loadQrReader, readQr } from '../../lib/qr-reader'

/** Pause zwischen zwei Bildern. Kürzer kostet nur Akku. */
const PAUSE_MS = 100
/** Derselbe Code zählt erst wieder, wenn er so lange nicht im Bild war. */
const GONE_MS = 2_000
/** So lange steht jedes Ergebnis mindestens, damit sich der Name lesen lässt, auch mit zwei Handys im Bild. */
const NEXT_MS = 1_000
const RELOAD_MS = 3_000
/** Lädt der Decoder so lange, soll die Person es erfahren. */
const SLOW_MS = 1_000

/** Entscheidet, welcher Code aus einem Bild als neu gilt. */
export function createCodeFilter() {
  /** Codes, die schon gemeldet sind oder nicht gemeint waren, mit der letzten Sichtung */
  const known = new Map<string, number>()
  let reportedAt = Number.NEGATIVE_INFINITY
  return (texts: string[], now: number): string | undefined => {
    for (const [text, at] of known) if (now - at > GONE_MS) known.delete(text)
    const helpers = texts.filter((text) => HELPER_QR_PATTERN.test(text))
    // Andere Codes neben dem eines Helfers sind nicht gemeint, etwa der auf einem Plakat dahinter.
    for (const text of texts)
      if (known.has(text) || (helpers.length > 0 && !helpers.includes(text))) known.set(text, now)
    const next = texts.find((text) => !known.has(text))
    if (next === undefined || now - reportedAt < NEXT_MS) return undefined
    known.set(next, now)
    reportedAt = now
    return next
  }
}

/**
 * Liest QR-Codes aus dem laufenden Kamerabild. Hält jemand sein Handy länger hin, zählt das nur einmal. `true` heißt, dass
 * der Decoder fehlt, weil er noch lädt oder ohne Verbindung nicht geladen werden konnte.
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
    const newCode = createCodeFilter()
    const canvas = document.createElement('canvas')
    const read = async () => {
      // Ein einzelnes unlesbares Bild ist kein Fehler, das nächste kommt gleich.
      const texts = video.current ? await readQr(video.current, canvas).catch(() => []) : []
      if (!active) return
      const text = newCode(texts, Date.now())
      if (text !== undefined) report(text)
      timer = setTimeout(read, PAUSE_MS)
    }
    const load = async () => {
      // Ohne gespeicherten Decoder dauert das bei schwachem Empfang lange. Kein Abbruch, sonst käme er nie an.
      const slow = setTimeout(() => active && setMissing(true), SLOW_MS)
      const loaded = await loadQrReader().then(
        () => true,
        () => false,
      )
      clearTimeout(slow)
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
