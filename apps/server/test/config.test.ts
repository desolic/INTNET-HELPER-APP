import { describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config.js'

describe('Konfiguration', () => {
  const base = { DATABASE_URL: 'postgres://x' }

  it('verlangt im Betrieb einen Mailserver', () => {
    const production = { ...base, NODE_ENV: 'production' }
    expect(() => loadConfig(production)).toThrow(/SMTP_URL: fehlt/)
    expect(() => loadConfig({ ...production, SMTP_URL: '' })).toThrow(/SMTP_URL: fehlt/)
    expect(loadConfig({ ...production, SMTP_URL: 'smtp://mail.example.org' }).SMTP_URL).toBe('smtp://mail.example.org')
    // In der Entwicklung landen Mails im Protokoll.
    expect(loadConfig(base).SMTP_URL).toBe('')
  })

  it('stört sich nicht an Variablen, die der Server nicht mehr kennt', () => {
    expect(loadConfig({ ...base, SESSION_SECRET: 'kurz' })).not.toHaveProperty('SESSION_SECRET')
  })
})
