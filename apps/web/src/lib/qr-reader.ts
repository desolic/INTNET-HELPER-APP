import type { readBarcodes } from 'zxing-wasm/reader'
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import { QR_READER_CACHE } from './qr-reader-cache'

/**
 * Liest QR-Codes aus Kamerabildern. Eigener Decoder statt der BarcodeDetector-API des Browsers: Safari hat sie nur hinter
 * einem Entwicklerschalter (docs/pflichtenheft.md, Abschnitt 4.5).
 */

/** Größte Kantenlänge des ausgewerteten Ausschnitts. Mehr kostet nur Zeit. */
const MAX_SIDE = 1080

/**
 * Legt den Decoder auf dem Gerät ab, damit Scannen ohne Verbindung geht. Er ist knapp 1 MB groß und fehlt deshalb im
 * Vorab-Speicher des Service Workers (sw.ts): Besucher und Helfer brauchen ihn nicht.
 */
export async function storeQrReader(): Promise<Response> {
  let cache: Cache | undefined
  try {
    cache = await caches.open(QR_READER_CACHE)
    const stored = await cache.match(wasmUrl)
    if (stored) return stored
  } catch {
    // Speicher gesperrt: Dann geht Scannen nur mit Verbindung.
  }
  const res = await fetch(wasmUrl)
  if (!res.ok) throw new Error(`QR-Decoder: HTTP ${res.status}`)
  try {
    // Die Adresse enthält einen Hash. Was schon da ist, gehört zu einer früheren Version der App.
    for (const old of (await cache?.keys()) ?? []) await cache?.delete(old)
    await cache?.put(wasmUrl, res.clone())
  } catch {
    // Speicher voll, siehe oben.
  }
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

/**
 * Ausschnitt des Kamerabilds, der auf dem Bildschirm zu sehen ist (object-fit: cover), und die Größe, in der er
 * ausgewertet wird. Ein Code am Rand darf nicht sichtbar sein, ohne gelesen zu werden.
 */
export function visiblePart(video: Pick<HTMLVideoElement, `${'video' | 'client'}${'Width' | 'Height'}`>) {
  const { videoWidth, videoHeight, clientWidth, clientHeight } = video
  const scale = Math.max(clientWidth / videoWidth, clientHeight / videoHeight)
  // Noch kein Bild oder nicht angezeigt
  if (!(scale > 0 && Number.isFinite(scale))) return null
  const width = clientWidth / scale
  const height = clientHeight / scale
  const shrink = Math.min(1, MAX_SIDE / Math.max(width, height))
  return {
    x: (videoWidth - width) / 2,
    y: (videoHeight - height) / 2,
    width,
    height,
    targetWidth: Math.round(width * shrink),
    targetHeight: Math.round(height * shrink),
  }
}

/** Inhalte aller QR-Codes im aktuellen Bild */
export async function readQr(video: HTMLVideoElement, canvas: HTMLCanvasElement): Promise<string[]> {
  const part = visiblePart(video)
  if (!part) return []
  const { x, y, width, height, targetWidth, targetHeight } = part
  // Nur bei Bedarf setzen, jedes Setzen leert die Fläche und belegt neuen Speicher.
  if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
    canvas.width = targetWidth
    canvas.height = targetHeight
  }
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return []
  context.drawImage(video, x, y, width, height, 0, 0, targetWidth, targetHeight)
  const read = await loadQrReader()
  const codes = await read(context.getImageData(0, 0, targetWidth, targetHeight), {
    formats: ['QRCode'],
    // Neben dem Helfercode kann ein anderer im Bild sein, etwa auf einem Plakat oder dem Handy daneben.
    maxNumberOfSymbols: 4,
    // Fanden in echten Fotos mit einem Code nicht mehr, kosteten aber Zeit (docs/pflichtenheft.md, Abschnitt 4.5).
    tryRotate: false,
    tryInvert: false,
  })
  return codes.map((code) => code.text)
}
