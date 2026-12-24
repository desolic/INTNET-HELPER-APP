import type { Page } from '@playwright/test'
import QRCode from 'qrcode'

/** Ersetzt die Kamera durch ein Canvas. hold() bestimmt, was darauf zu sehen ist. */
export async function fakeCamera(page: Page) {
  await page.addInitScript(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 1080
    canvas.height = 1920
    const context = canvas.getContext('2d') as CanvasRenderingContext2D
    let code: HTMLImageElement | null = null
    setInterval(() => {
      context.fillStyle = '#556'
      context.fillRect(0, 0, 1080, 1920)
      if (code) context.drawImage(code, 340, 760, 400, 400)
    }, 50)
    Object.assign(window, {
      showQr: async (src: string | null) => {
        if (!src) {
          code = null
          return
        }
        const image = new Image()
        image.src = src
        await image.decode()
        code = image
      },
    })
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: async () => canvas.captureStream(20) },
    })
  })
}

/** Hält einen Code mit diesem Inhalt vor die Kamera, null nimmt ihn weg. */
export async function hold(page: Page, payload: string | null) {
  const src = payload && (await QRCode.toDataURL(payload, { width: 400, margin: 2 }))
  await page.evaluate((s) => (window as unknown as { showQr: (s: string | null) => Promise<void> }).showQr(s), src)
}
