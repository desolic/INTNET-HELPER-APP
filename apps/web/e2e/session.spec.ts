import { expect, type Page, test } from '@playwright/test'

/**
 * Abmelden und Rücksprungziel nach dem Anmelden.
 *
 * Die Tests melden sich mit Konten aus den Testdaten des Seeds an, statt neue Konten anzulegen: Der Server
 * begrenzt Registrierungen je IP-Adresse auf wenige pro Minute, und die übrigen Tests registrieren schon Konten.
 */

/** Passwort der Testkonten, wie es der Seed setzt (apps/server/src/db/seed.ts). */
const PASSWORD = process.env.SEED_PASSWORD ?? 'testpasswort-123'

/** Je Gerät und Test ein eigenes Testkonto, damit sich die Tests nicht gegenseitig abmelden. */
const ACCOUNTS: Record<string, [string, string]> = {
  iphone: ['helfer101@example.org', 'helfer102@example.org'],
  android: ['helfer103@example.org', 'helfer104@example.org'],
}

function account(index: 0 | 1): string {
  return (ACCOUNTS[test.info().project.name] ?? ['helfer105@example.org', 'helfer106@example.org'])[index]
}

async function login(page: Page, email: string, next: string) {
  await page.goto(`/anmelden?next=${encodeURIComponent(next)}`)
  await page.getByLabel('E-Mail-Adresse').fill(email)
  await page.getByLabel('Passwort').fill(PASSWORD)
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click()
}

test('Abmelden ohne Verbindung lässt das Konto angemeldet und zeigt eine Meldung, mit Verbindung endet die Sitzung', async ({
  page,
  context,
}) => {
  // Ein Pfad der App bleibt als Rücksprungziel erhalten.
  await login(page, account(0), '/helfer/profil')
  await expect(page).toHaveURL('/helfer/profil')
  const logout = page.getByRole('button', { name: 'Abmelden', exact: true })
  await expect(logout).toBeVisible()

  // Ohne Verbindung erreicht die Abmeldung den Server nicht. Die Sitzung gilt weiter, also bleibt das Profil stehen.
  await context.setOffline(true)
  await logout.click()
  await expect(page.getByText(/Abmelden braucht eine Verbindung zum Server/)).toBeVisible()
  await expect(page).toHaveURL('/helfer/profil')
  await expect(page.getByRole('heading', { name: 'Profil', exact: true })).toBeVisible()
  await context.setOffline(false)

  const request = page.waitForRequest((r) => r.url().endsWith('/api/auth/logout') && r.method() === 'POST')
  await logout.click()
  expect((await (await request).response())?.status()).toBe(204)
  await expect(page).toHaveURL('/')

  // Auch nach neuem Laden kennt der Server keine Sitzung mehr.
  await page.goto('/helfer')
  await expect(page.getByText('Für den Helferbereich brauchst du ein Konto.')).toBeVisible()
})

test('Anmelden mit einem Rücksprungziel, das der Browser als fremde Adresse liest, bleibt in der App', async ({
  page,
}) => {
  // „/\host“ liest der URL-Parser wie „//host“, obwohl es mit einem einzelnen „/“ beginnt.
  await login(page, account(1), '/\\example.org/fremd')
  await expect(page).toHaveURL('/helfer')
  await expect(page.getByRole('heading', { name: 'Meine Schichten' })).toBeVisible()
})
