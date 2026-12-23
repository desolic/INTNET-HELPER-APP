// Erzeugt alle App-Icons aus dem offiziellen Logo (brand/logo-roemersee-600.png, Quelle siehe docs/ci.md).
// Aufruf: pnpm --filter @roa/web icons
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const root = fileURLToPath(new URL('../', import.meta.url))
const out = `${root}public/icons/`
const logo = `data:image/png;base64,${readFileSync(`${root}brand/logo-roemersee-600.png`).toString('base64')}`

// scale: Anteil der Kantenlänge, den das runde Logo einnimmt. background: null = transparent.
const targets = [
  // Logo pur mit transparenten Ecken: Favicon, Kopfzeile, Manifest-Icons für "any".
  { file: 'favicon-32.png', size: 32, scale: 1, background: null },
  { file: 'icon-192.png', size: 192, scale: 1, background: null },
  { file: 'icon-512.png', size: 512, scale: 1, background: null },
  // iOS füllt Transparenz nicht schön auf, deshalb weiß und randlos quadratisch; iOS rundet die Ecken selbst.
  { file: 'apple-touch-icon.png', size: 180, scale: 0.86, background: '#ffffff' },
  // Maskierbar: Das Logo bleibt im Sicherheitskreis (Radius 40 % der Kantenlänge).
  { file: 'icon-maskable-512.png', size: 512, scale: 0.78, background: '#ffffff' },
]

const browser = await chromium.launch()
const page = await browser.newPage()
for (const t of targets) {
  const inner = Math.round(t.size * t.scale)
  await page.setViewportSize({ width: t.size, height: t.size })
  await page.setContent(
    `<html><body style="margin:0;display:grid;place-items:center;width:${t.size}px;height:${t.size}px;background:${t.background ?? 'transparent'}"><img src="${logo}" width="${inner}" height="${inner}" style="display:block"></body></html>`,
  )
  await page.waitForFunction(() => document.querySelector('img')?.complete)
  await page.screenshot({ path: `${out}${t.file}`, omitBackground: t.background === null })
}
await browser.close()
console.log('Icons erzeugt in', out)
