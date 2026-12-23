import type { readBarcodes } from 'zxing-wasm/reader'
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'

/**
 * Liest QR-Codes aus Kamerabildern. Eigener Decoder statt der BarcodeDetector-API des Browsers: Safari hat sie nur hinter
 * einem Entwicklerschalter (docs/pflichtenheft.md, Abschnitt 4.5).
 */
const CACHE_NAME = 'roa-qr-reader'
/** Größte Kantenlänge des ausgewerteten Ausschnitts. Mehr kostet nur Zeit. */
const MAX_SIDE = 1080

/**
 * Legt den Decoder auf dem Gerät ab, damit Scannen ohne Verbindung geht. Er ist knapp 1 MB groß und fehlt deshalb im
 * Vorab-Speicher des Service Workers (vite.config.ts): Besucher und Helfer brauchen ihn nicht.
 */
export async function storeQrReader(): Promise<Response> {
  const cache = await caches.open(CACHE_NAME)
  const stored = await cache.match(wasmUrl)
  if (stored) return stored
  const res = await fetch(wasmUrl)
  if (!res.ok) throw new Error(`QR-Decoder: HTTP ${res.status}`)
  // Die Adresse enthält einen Hash. Was schon da ist, gehört zu einer früheren Version der App.
  for (const old of await cache.keys()) await cache.delete(old)
  await cache.put(wasmUrl, res.clone())
  return res
}

async function load() {
  const [zxing, wasm] = await Promise.all([
    import('zxing-wasm/reader'),
    storeQrReader().then((res) => res.arrayBuffer()),
  ])
  await zxing.prepareZXingModule({ overrides: { wasmBinary: wasm }, fireImmediately: true })
  return zxing.readBarcodes
}

let reader: Promise<typeof readBarcodes> | null = null

/** Lädt den Decoder einmal. Nach einem Fehler, etwa ohne Verbindung, versucht es der nächste Aufruf neu. */
export function loadQrReader(): Promise<typeof readBarcodes> {
  reader ??= load().catch((err) => {
    reader = null
    throw err
  })
  return reader
}

/** Text des QR-Codes in der Mitte des aktuellen Bilds, null ohne Code oder ohne Bild */
export async function readQr(video: HTMLVideoElement, canvas: HTMLCanvasElement): Promise<string | null> {
  const { videoWidth, videoHeight } = video
  const crop = Math.min(videoWidth, videoHeight)
  if (crop === 0) return null
  const side = Math.min(crop, MAX_SIDE)
  // Nur bei Bedarf setzen, jedes Setzen leert die Fläche und belegt neuen Speicher.
  if (canvas.width !== side) canvas.width = canvas.height = side
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  context.drawImage(video, (videoWidth - crop) / 2, (videoHeight - crop) / 2, crop, crop, 0, 0, side, side)
  const read = await loadQrReader()
  const [code] = await read(context.getImageData(0, 0, side, side), {
    formats: ['QRCode'],
    maxNumberOfSymbols: 1,
    // Fanden in den Testbildern keinen Code mehr, machten Bilder ohne Code aber langsamer.
    tryHarder: false,
    tryRotate: false,
    tryInvert: false,
  })
  return code?.text ?? null
}
