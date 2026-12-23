# INTNET-HELPER-APP

DESOLIC-IT PROJECT 67Z782

Helfer- und Festival-App für das Römersee Open Air: eine Eigenentwicklung als Progressive Web App (PWA) mit Schichten
und Infos für Helfer, Steuerung für Bereichsleitungen und Orga sowie Programm und Infos für Besucher.

Stand 23.12.2026: in Entwicklung. Schicht-Infos gehen per Web Push raus und zusätzlich per E-Mail, wenn Push nicht
ankommt (LH-F-50, LH-F-52). Bereichsleitungen sehen die Besetzung ihrer Schichten, geben Eintragungen frei und checken
Helfer per QR-Code ein, auch ohne Verbindung (LH-F-80 bis LH-F-82). Push und Kamera sind auf echten Geräten noch nicht
getestet.
Für den Betrieb sind Docker und Caddy als Reverse Proxy geplant, die Dateien dafür gibt es noch nicht.

## Verzeichnisse

| Pfad              | Inhalt                                                                                                           |
| ----------------- | ---------------------------------------------------------------------------------------------------------------- |
| `apps/server`     | Backend: Fastify (Node.js, TypeScript), PostgreSQL über Kysely, E-Mail über nodemailer                           |
| `apps/web`        | Frontend: React 19, Vite, TypeScript, PWA mit vite-plugin-pwa, TanStack Query mit Speicher in IndexedDB, i18next |
| `packages/shared` | Gemeinsamer Code für Server und Web: zod-Schemas, Konstanten, Zeitfunktionen                                     |
| `docs`            | Lastenheft, Pflichtenheft, CI, Recherche zum Ist-Zustand und Testbericht zum Engelsystem                         |
| `tools`           | Skript und Router des Engelsystem-Handytests (`tools/engelsystem-test`)                                          |

## Lokale Entwicklung

### Voraussetzungen

- Node.js 26 laut `.nvmrc`, mindestens 22 laut `engines` in `package.json`
- pnpm 10.28.0 laut `packageManager` in `package.json`
- PostgreSQL. Eine Version ist im Repo nicht festgelegt.

### Einrichten und starten

```bash
pnpm install
pnpm --filter @roa/shared build                  # packages/shared wird aus dist/ eingebunden
cp apps/server/.env.example apps/server/.env     # Werte anpassen, siehe unten
pnpm db:migrate
pnpm db:seed
pnpm dev
```

- `packages/shared` wird über `dist/` eingebunden (`exports` in `packages/shared/package.json`). Deshalb vor
  `pnpm dev`, `pnpm typecheck` und `pnpm test` einmal bauen. `pnpm dev` startet nur `apps/*`. Wer an
  `packages/shared` arbeitet, lässt zusätzlich `pnpm --filter @roa/shared dev` laufen.
- Der Server liest `apps/server/.env` (`apps/server/src/env.ts`). Die Datenbank aus `DATABASE_URL` muss es schon
  geben. Ohne `SMTP_URL` schreibt der Server Mails nur ins Log. Mit `NODE_ENV=production` startet er ohne diese Angabe
  nicht.
- Web Push braucht VAPID-Schlüssel in `apps/server/.env` (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`). Erzeugen mit
  `pnpm --filter @roa/server exec web-push generate-vapid-keys`. Ohne Schlüssel gibt es kein Push, dann gehen alle
  Schicht-Infos per E-Mail raus. Mit nur einem der beiden startet der Server nicht. Weitere Einstellungen dazu stehen in
  `apps/server/.env.example`.
- Läuft der Server hinter einem Reverse Proxy, muss `TRUST_PROXY` dessen Adresse nennen. Sonst zählen die
  Anfragegrenzen alle Aufrufer als eine Adresse. Lokal ist nichts einzutragen.
- `pnpm db:seed` legt Testdaten mit erfundenen Personen an und bricht ab, wenn die Datenbank schon Daten enthält.
  `pnpm db:seed -- --reset` löscht vorher **alle** Daten. Die Testkonten und ihr Passwort gibt der Befehl am Ende
  aus, Einzelheiten in `apps/server/src/db/seed.ts`. Mit `pnpm db:seed -- --reset --live` läuft das Festival gerade:
  So lassen sich Check-in und Übersicht der Bereichsleitung ausprobieren.
- Die Kamera für den Scanner gibt der Browser nur über HTTPS oder auf `localhost` frei.
- `pnpm dev` startet den Server (Port 3000 laut `.env.example`) und die Web-App unter http://localhost:5173.
  Vite leitet `/api` an den Server weiter.

### Prüfungen

```bash
pnpm lint         # Biome
pnpm typecheck
pnpm test         # Vitest, die Server-Tests brauchen PostgreSQL
pnpm build
```

Die Server-Tests legen die Testdatenbank aus `TEST_DATABASE_URL` bei jedem Lauf neu an (Standardwert in
`apps/server/test/global-setup.ts`). Der Datenbanknutzer braucht dafür das Recht, Datenbanken anzulegen und zu löschen.

### Ende-zu-Ende-Tests

Die Tests in `apps/web/e2e` laufen mit Playwright in den Profilen „iPhone 13“ (WebKit) und „Pixel 7“ (Chromium).
Ein drittes Profil „push“ (Chromium im neuen Headless-Modus) prüft den Push-Empfang im Service Worker.
`account.spec.ts` läuft nur im Profil „Pixel 7“, weil der Server die Anmeldungen je Minute begrenzt. Aus demselben Grund
zwischen zwei vollen Läufen etwa eine Minute warten.
Sie brauchen die gebaute Web-App, Testdaten und einen laufenden Server, der die Web-App selbst ausliefert
(`WEB_DIST_DIR`, `PUBLIC_URL`) und VAPID-Schlüssel hat. Basis-URL ist http://localhost:3000, änderbar über
`E2E_BASE_URL` (`apps/web/playwright.config.ts`).

```bash
pnpm build
pnpm db:seed -- --reset --live                   # löscht alle Daten in DATABASE_URL
PUBLIC_URL=http://localhost:3000 WEB_DIST_DIR=../web/dist pnpm --filter @roa/server start
# in einem zweiten Terminal:
pnpm --filter @roa/web exec playwright install chromium webkit   # einmalig
pnpm --filter @roa/web e2e                       # oder in apps/web: pnpm e2e
```

Die Emulation ersetzt keinen Test auf echten Geräten.

## Dokumentation

- [Lastenheft](docs/lastenheft.md): was die App leisten soll (Entwurf, vom Verein noch zu bestätigen)
- [Pflichtenheft](docs/pflichtenheft.md): wie die Anforderungen umgesetzt werden (Version 0.3 vom 23.12.2026 mit
  der Entscheidung für die Eigenentwicklung als PWA, Architektur, Datenmodell und Stand je Anforderung)
- [CI](docs/ci.md): Farben, Schrift und Logo von roemersee.de, ihre Umsetzung in der App und der Umgang mit Notch,
  Dynamic Island und Android-Aussparungen
