import { describe, expect, it } from 'vitest'
import de from './de.json'

describe('Meldung bei zu vielen Versuchen', () => {
  // Die Sperren des Servers dauern unterschiedlich lang: eine Minute beim Anmelden, zehn bei der Test-Benachrichtigung.
  it('nennt keine feste Wartezeit', () => {
    expect(de.errors.rate_limited).not.toMatch(/\d|eine Minute/)
  })
})

describe('Anleitung zum Home-Bildschirm auf iPhone und iPad', () => {
  const texts = { 'install.ios': de.install.ios, 'profile.push.needsInstall': de.profile.push.needsInstall }

  for (const [key, text] of Object.entries(texts)) {
    // Safari ab iOS 26 zeigt „Teilen“ im Standard-Layout erst nach dem Tippen auf „…“ (Apple, iPhone-Benutzerhandbuch).
    it(`${key} nennt den Weg über „…“ zu „Teilen“ und den direkten Weg über das Teilen-Symbol`, () => {
      expect(text).toContain('auf „…“ und dann auf „Teilen“ tippen')
      expect(text).toContain('oder direkt auf das Teilen-Symbol, wenn es sichtbar ist')
      expect(text).toContain('„Zum Home-Bildschirm“')
    })
  }
})
