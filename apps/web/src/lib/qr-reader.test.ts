import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { storeQrReader, visiblePart } from './qr-reader'
import { addNewQrReader, removeOldQrReader } from './qr-reader-update'

vi.mock('zxing-wasm/reader/zxing_reader.wasm?url', () => ({ default: '/assets/reader-neu.wasm' }))
const NEW = '/assets/reader-neu.wasm'
const OLD = '/assets/reader-alt.wasm'

/** Nachbildung von Cache mit dem, was hier gebraucht wird */
class FakeCache {
  urls: string[] = []
  full = false
  match = vi.fn(async (url: string) => (this.urls.includes(url) ? `gespeichert ${url}` : undefined))
  keys = async () => this.urls.map((url) => ({ url: `https://example.org${url}` }))
  delete = async (request: { url: string }) => {
    this.urls = this.urls.filter((url) => !request.url.endsWith(url))
    return true
  }
  put = async (url: string) => {
    if (this.full) throw new DOMException('voll', 'QuotaExceededError')
    this.urls.push(url)
  }
  add = this.put
}
let cache: FakeCache
const asCache = () => cache as unknown as Cache
const response = { ok: true, clone: () => response }
const fetchReader = vi.fn(async () => response)

beforeEach(() => {
  cache = new FakeCache()
  fetchReader.mockClear()
  vi.stubGlobal('caches', { open: vi.fn(async () => cache) })
  vi.stubGlobal('fetch', fetchReader)
})
afterEach(() => vi.unstubAllGlobals())

describe('storeQrReader', () => {
  it('lädt den Decoder einmal und ersetzt den einer früheren Version', async () => {
    cache.urls = [OLD]
    expect(await storeQrReader()).toBe(response)
    expect(cache.urls).toEqual([NEW])
    expect(await storeQrReader()).toBe(`gespeichert ${NEW}`)
    expect(fetchReader).toHaveBeenCalledTimes(1)
  })

  it('liefert den Decoder auch, wenn der Speicher voll oder gesperrt ist', async () => {
    cache.full = true
    expect(await storeQrReader()).toBe(response)
    cache.match.mockRejectedValueOnce(new Error('kaputt'))
    expect(await storeQrReader()).toBe(response)
    vi.stubGlobal('caches', { open: () => Promise.reject(new DOMException('', 'SecurityError')) })
    expect(await storeQrReader()).toBe(response)
    vi.stubGlobal('caches', undefined)
    expect(await storeQrReader()).toBe(response)
  })

  it('speichert keine Fehlerseite', async () => {
    fetchReader.mockResolvedValueOnce({ ...response, ok: false })
    await expect(storeQrReader()).rejects.toThrow()
    expect(cache.urls).toEqual([])
  })
})

describe('Update der App', () => {
  it('lädt den neuen Decoder vorab, wenn schon einer da ist, und löscht den alten erst beim Wechsel', async () => {
    cache.urls = [OLD]
    await addNewQrReader(asCache(), NEW)
    expect(cache.urls).toEqual([OLD, NEW])
    await removeOldQrReader(asCache(), NEW)
    expect(cache.urls).toEqual([NEW])
    await addNewQrReader(asCache(), NEW)
    expect(cache.urls).toEqual([NEW])
  })

  it('lädt nichts auf Geräten, die nicht scannen, und behält ohne den neuen den alten', async () => {
    await addNewQrReader(asCache(), NEW)
    expect(cache.urls).toEqual([])
    cache.urls = [OLD]
    await removeOldQrReader(asCache(), NEW)
    expect(cache.urls).toEqual([OLD])
  })
})

describe('visiblePart', () => {
  const part = (videoWidth: number, videoHeight: number, clientWidth: number, clientHeight: number) =>
    visiblePart({ videoWidth, videoHeight, clientWidth, clientHeight })

  it('nimmt genau den Ausschnitt, den der Bildschirm zeigt', () => {
    // Hochformat: Das hohe Bild ist oben und unten abgeschnitten.
    expect(part(1080, 1920, 390, 390)).toEqual({
      x: 0,
      y: 420,
      width: 1080,
      height: 1080,
      targetWidth: 1080,
      targetHeight: 1080,
    })
    // Querformat: Zu sehen ist die volle Breite.
    expect(part(1920, 1080, 400, 200)).toEqual({
      x: 0,
      y: 60,
      width: 1920,
      height: 960,
      targetWidth: 1080,
      targetHeight: 540,
    })
  })

  it('vergrößert kleine Bilder nicht', () => {
    expect(part(640, 480, 320, 320)).toMatchObject({ x: 80, width: 480, targetWidth: 480, targetHeight: 480 })
  })

  it('wartet auf das erste Bild', () => {
    expect(part(0, 0, 390, 390)).toBeNull()
    expect(part(1080, 1920, 0, 0)).toBeNull()
  })
})
