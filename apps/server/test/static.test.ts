import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { loadConfig } from '../src/config.js'
import { createDb } from '../src/db/index.js'
import { TEST_DATABASE_URL } from './global-setup.js'
import { ageSessions, registerUser, resetDb } from './helpers.js'

describe('Auslieferung der Web-App', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'roa-web-'))
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>App</title>')
  writeFileSync(join(dir, 'sw.js'), 'self.x=1')
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'assets', 'index-abc.js'), 'console.log(1)')
  mkdirSync(join(dir, 'icons'))
  writeFileSync(join(dir, 'icons', 'icon-192.png'), 'png')
  const db = createDb(TEST_DATABASE_URL, 1)
  const config = loadConfig({
    DATABASE_URL: TEST_DATABASE_URL,
    WEB_DIST_DIR: dir,
  })
  const app = await buildApp({ config, db })
  afterAll(async () => {
    await app.close()
    await db.destroy()
  })

  it('liefert index.html für Pfade der App', async () => {
    const res = await app.inject({ method: 'GET', url: '/helfer/schichten' })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('text/html')
    expect(res.body).toContain('<title>App</title>')
  })

  it('antwortet für fehlende Dateien mit 404 statt mit index.html', async () => {
    for (const url of ['/assets/index-alt.js', '/icons/gibtsnicht.png', '/favicon.ico']) {
      const res = await app.inject({ method: 'GET', url })
      expect(res.statusCode, url).toBe(404)
      expect(res.headers['content-type'], url).not.toContain('text/html')
    }
    const withQuery = await app.inject({ method: 'GET', url: '/passwort-neu?token=a.b' })
    expect(withQuery.statusCode).toBe(200)
  })

  it('antwortet unter /api weiter mit JSON-404', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/gibtsnicht' })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('not_found')
  })

  it('speichert den Service Worker nicht zwischen, gehashte Dateien lange', async () => {
    const sw = await app.inject({ method: 'GET', url: '/sw.js' })
    expect(sw.headers['cache-control']).toBe('no-cache')
    const asset = await app.inject({ method: 'GET', url: '/assets/index-abc.js' })
    expect(asset.headers['cache-control']).toContain('immutable')
  })

  it('hält das Symbol der Mitteilungen vor, auch nach Ablauf der Woche', async () => {
    const icon = await app.inject({ method: 'GET', url: '/icons/icon-192.png' })
    expect(icon.statusCode).toBe(200)
    expect(icon.headers['cache-control']).toBe('public, max-age=604800, stale-while-revalidate=31536000')
  })

  it('setzt das Sitzungs-Cookie nie an einer statischen Datei', async () => {
    await resetDb(db)
    const user = await registerUser(app)
    await ageSessions(db, user.id)
    for (const url of ['/assets/index-abc.js', '/icons/icon-192.png', '/helfer']) {
      const res = await app.inject({ method: 'GET', url, headers: { cookie: user.cookie } })
      expect(res.statusCode, url).toBe(200)
      expect(res.headers['set-cookie'], url).toBeUndefined()
    }
    // Dieselbe Sitzung wird an der API verlängert.
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: user.cookie } })
    expect(me.headers['set-cookie']).toContain('roa_session=')
  })

  it('setzt Sicherheits-Header', async () => {
    const res = await app.inject({ method: 'GET', url: '/' })
    expect(res.headers['content-security-policy']).toContain("default-src 'self'")
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    // Ohne HTTPS kein Hochstufen auf https, sonst lädt WebKit lokal keine Dateien.
    expect(res.headers['content-security-policy']).not.toContain('upgrade-insecure-requests')
    expect(res.headers['strict-transport-security']).toBeUndefined()
  })
})
