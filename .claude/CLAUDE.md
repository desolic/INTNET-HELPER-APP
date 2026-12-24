# Projekt: Helfer-App für das Römersee Open Air

## Arbeitsregeln (Stand 23.12.2026)

Gilt für jede Änderung in diesem Repo. Der Block steht wortgleich in allen Repos
und wird nur zentral geändert.

- Autor und Committer: Desolic Digital Media
  <29438240+desolic-it@users.noreply.github.com>, im Klon gesetzt mit
  `git config user.name` und `git config user.email`. Commits unsigniert
  (`git config commit.gpgsign false`), Zeitzone Europe/Berlin.
- Commit-Nachricht: Betreff und Text auf Deutsch, keine weiteren Zeilen.
- Branches: `intnet/<thema>` mit sprechendem Thema, ohne Zufallsteil. Ein vom
  Inhaber oder im Auftrag genannter Branch geht vor. Nie selbst mergen. Kein
  erzwungener Push, außer der Inhaber gibt ihn frei oder ein Auftrag schreibt
  ihn vor. Auf main/master nur pushen, wenn der Inhaber es für das Repo freigibt.
- PR-Texte: Änderung, Belege, Prüfergebnis, sonst nichts. Gibt ein Auftrag den
  PR-Text vor, gilt der Auftrag.
- Pull Requests werden als Entwurf angelegt. PR-Text-Änderungen, Kommentare,
  Reviews, Releases und Tags nur auf Ansage des Inhabers.
- Commits, PR-Texte, Code und Doku enthalten nur Projektbezogenes, keine
  absoluten Pfade außerhalb des Repos.
- Projektdoku ist die Datei mit diesem Block (Websites: `.quelle/CLAUDE.md`).
  Dorthin kommt, was neben dem Code anfällt: Beschreibung, Fakten,
  Entscheidungen, Offenes, Changelog. Jede Änderung am Repo bringt ihren
  Eintrag im selben Commit mit. Fakten nur belegt, mit Quelle und Prüfdatum;
  Unbelegtes als unbelegt kennzeichnen.
- Nicht in die Doku: Zugangsdaten, personenbezogene Daten, interne Adressen,
  offene Sicherheitslücken. In öffentlichen Repos auch nichts aus privaten Repos.
- Vor jedem Push: `git fetch origin '+refs/heads/*:refs/remotes/origin/*'`,
  dann zeigt `git log --format='%an <%ae> %ad | %cn <%ce> %cd' HEAD --not --remotes`
  nur Name und Adresse oben und +0100/+0200, und keine dieser Commits trägt eine
  Signatur (`git cat-file commit <sha>` ohne Zeile `gpgsig`).

## Regeln für dieses Projekt

- Antworte auf Deutsch.
- Nur belegbare Informationen, möglichst aus mehreren Quellen. Nichts erfinden, nichts zusammenreimen.
- Vor Antworten auf Sachfragen eine aktuelle Websuche machen.
- Unbelegtes ausdrücklich als unbelegt kennzeichnen.
- **Keine Namen anderer Festivals oder Apps, die als Vorbild dienen, ins Repo schreiben.** Das gilt auch für
  Commit-Nachrichten, PR-Texte, Branch-Namen und Code-Kommentare. Wunsch des Inhabers, das Repo ist öffentlich.
- Keine personenbezogenen Daten (Namen, Telefonnummern, Einladungslinks) ins Repo.
- Das Repo ist öffentlich: Pull Requests als Entwurf anlegen, der Inhaber prüft und mergt sie.

## Stand der Arbeit

Begonnen am 02.12.2026, fortgesetzt ab dem 03.12.2026.
Auf `main` liegen seit dem 23.12.2026 das App-Grundgerüst, Lastenheft, Pflichtenheft, Rechercheergebnisse und ein
Testbericht. Neue Teile entstehen auf eigenen Branches, zuletzt die Ansicht der Bereichsleitung auf
`intnet/bereichsleitung-checkin`.
Diese Datei hält fest, was recherchiert, geprüft, entschieden und noch offen ist.

## Ziel

Eine Helfer- und Festival-App für das Römersee Open Air: Schichten und Infos für Helfer, Steuerung für Bereichsleitungen
und Orga, Programm und Infos für Besucher.

## Projektstand (24.12.2026)

- Auftraggeber ist der Römersee Kulturverein, Auftragnehmer der Nutzer.
- Erste Version zum Festival im **Sommer 2027**. Betrieb und Wartung mehrjährig durch den Auftragnehmer.
  **Dringend zu klären:** Ein Termin für 2027 ist nicht veröffentlicht. miz.org nennt als Turnus „Alle 2 Jahre“,
  die letzten Ausgaben waren 2024 und 2026. Dann wäre das nächste Festival erst 2028 (Lastenheft, offener Punkt 12).
- Anforderungen aufgenommen: [`docs/lastenheft.md`](docs/lastenheft.md) (v0.2, Entwurf vom 21.12.2026,
  Bestätigung durch den Verein steht aus).
- Pflichtenheft: [`docs/pflichtenheft.md`](docs/pflichtenheft.md) (v0.3 vom 24.12.2026). Es enthält die Bewertung der
  Lösungswege, die Entscheidung vom 10.12.2026, Architektur, Datenmodell, Benachrichtigungen, Check-in, Sicherheit und
  den Stand je Anforderung.
- Kern-Anforderungen:
  - Einteilungs-Algorithmus alle 30 Minuten mit Bestätigung durch Bereichsleitung bzw. zentrale Orga,
    Annahme durch den Helfer und Notfall-Einteilung
  - Check-in per QR-Code
  - Meldungen bei Unterbesetzung
  - Push und Chat
  - Besucherteil mit Lineup, Lageplan, Getränkekarte und Bar-Öffnungszeiten
  - Offline so weit wie möglich
  - Self-Hosting
- Personalschlüssel liefert der Nutzer nach.
- Entschieden am 03.12.2026: Oberfläche auf Deutsch, Englisch später (LH-NF-07); Gutscheine nach geleisteten Stunden (LH-F-41).
- Entschieden am 10.12.2026: Eigenentwicklung als PWA für alle Rollen, siehe „Technische Entscheidung“.
- Vorgaben vom 11.12.2026:
  - CI von roemersee.de übernommen, dokumentiert in [`docs/ci.md`](docs/ci.md). Das offizielle Logo ist das App-Icon.
    Ob der Verein die Nutzung in der App und im öffentlichen Repo freigibt, ist noch zu bestätigen.
  - Eine Schicht dauert höchstens 2 Stunden (LH-F-17).
  - Notch, Dynamic Island und Android-Aussparungen werden berücksichtigt (Safe Areas).
  - Schicht-Benachrichtigungen gehen auch per E-Mail raus, falls Push bei jemandem nicht funktioniert
    (neue Anforderung LH-F-52).
- Umgesetzt: Registrierung, Login, Passwort zurücksetzen, Schichtplan mit Eintragen
  und Austragen, „Meine Schichten“, Profil, persönlicher QR-Code, Schicht-Infos und Erinnerungen per Web Push
  und E-Mail (LH-F-50, LH-F-52).
  Web Push ist umgesetzt (Stand 23.12.2026): Abo je Gerät im Profil, Empfangsbestätigung durch den Service Worker,
  E-Mail als Ersatz. Für Apples Push-Dienst hat die Nutzlast das Format Declarative Web Push, für alle anderen Dienste
  dieselbe Struktur ohne dieses Kennzeichen (`apps/server/src/lib/push.ts`).
  Geprüft mit Unit-Tests und in Chromium (Emulation).
  **Auf echten Geräten, vor allem auf dem iPhone, ist Push noch nicht getestet.**
- Umgesetzt am 24.12.2026: Ansicht der Bereichsleitung mit Übersicht, Freigaben, Check-in und Schichtende per QR-Code
  oder von Hand, Scans auch ohne Verbindung (LH-F-14, -30, -40, -80, -82, Teile von LH-F-31 und -81). Regeln und Grenzen
  stehen im Pflichtenheft, Abschnitt 4.5. **Kamera und Scannen sind auf echten Geräten noch nicht getestet.**
- Orga-Verwaltung und Besucherteil sind noch Platzhalter.

## Festival: Römersee Open Air, geprüft am 03.12.2026 auf roemersee.de

- 37. Römersee Open Air (2026), veranstaltet vom ehrenamtlichen Römersee Kulturverein e. V.
  Das Festival besteht laut roemersee.de „seit 1981“. Der Verein wurde erst 2000 gegründet
  (roemersee.de/ueber-uns/, ebenso Heilbronner Stimme vom 13.08.2024).
  Ort: Villa Rustica am Römersee bei Bad Rappenau-Zimmerhof.
- „Eintritt frei, Zelten frei, Gedanken frei!“ Finanzierung über Getränke, Essen, Sponsoren und Spenden.
- 2026 war es für Freitag, 14., und Samstag, 15. August angesetzt (roemersee.de/ueber-uns/, Lineup).
  Die Helferliste nennt den 14. bis 16. August, weil Küchenschichten bis Sonntag laufen.
  Der nächste Termin ist nicht veröffentlicht (siehe Projektstand).
- Helfer bekommen Gutscheine für Essen und Trinken sowie ein Helfer-Shirt.
- Besucher: laut Verein „jeweils rund 2.000“ je Festival (roemersee.de/ueber-uns/). Für 2024 schrieb die
  Heilbronner Stimme „Etwa 1500 Besucherinnen und Besucher pro Tag werden erwartet“ (Artikel vom 13.08.2024, als Bild
  auf roemersee.de/bilder/). Verzeichnisse nennen höhere Werte: festivalhopper.de für 2019 „3500 Besucher erwartet“,
  festival-alarm.com für 2024 „4000“ (von Nutzern gepflegt, mit falschem Gründungsjahr).
- **Ist-Zustand:** Die Schichtpläne laufen über helferliste.online.
  2026 gab es 8 Bereiche mit 51 Schichten und 195 Plätzen, davon 123 belegt (72 offen).
  Dazu kam der Aufbau ohne feste Schichten mit 12 Eintragungen.
  Wie viele verschiedene Personen das waren, ist öffentlich nicht sichtbar. Beim Nutzer erfragen.
- Details: [`docs/recherche-ist-zustand.md`](docs/recherche-ist-zustand.md).

## Technische Entscheidung (10.12.2026)

Der Nutzer (Auftragnehmer) hat entschieden: **Eigenentwicklung als PWA für alle Rollen** (Helfer, Bereichsleitung,
Orga, Besucher).

- Frontend: React, Vite und TypeScript.
- Backend: Fastify (Node.js), PostgreSQL mit Kysely.
- Betrieb: Caddy als Reverse Proxy, Docker. Caddy- und Docker-Dateien gibt es noch nicht, sie sind geplant.

Nicht gewählt wurden ein fertiges Tool (Engelsystem selbst hosten, Ordio als Dienst, weiter helferliste.online oder
eine Event-/Crew-App eines Drittanbieters) und eine native App für den Store.
Geklärt war am 03.12.2026: Auftrag für den Verein, 100–200 Helfer, Self-Hosting, keine Vorgabe zwischen Web-App und
Store-App. Laut Bewertung im Pflichtenheft (Abschnitt 3) erfüllt nur eine Eigenentwicklung alle Muss-Anforderungen
zusammen mit dem Self-Hosting. Die frühere Empfehlung vom 02.12.2026 ist damit überholt.
Dass Push-Nachrichten einer Store-App zuverlässiger ankommen als Web Push, ist nicht belegt.

## Entwicklung

pnpm-Monorepo (Node ab 22 laut `package.json`, `.nvmrc` nennt 26): `apps/server` (Fastify, Kysely, nodemailer),
`apps/web` (React 19, Vite, vite-plugin-pwa, TanStack Query mit IndexedDB-Persistenz, i18next),
`packages/shared` (zod-Schemas, Konstanten).

- Einrichten: `pnpm install`, dann `apps/server/.env.example` nach `apps/server/.env` kopieren und anpassen.
- PostgreSQL 16 lokal: Rolle `roa` mit Passwort `roa` und Datenbank `roa` (wie in `.env.example`).
  Die Tests löschen und erzeugen die Testdatenbank `roa_test` selbst (`apps/server/test/global-setup.ts`),
  die Rolle braucht dafür die Rechte (lokal ist sie Superuser).
- Läuft PostgreSQL nach einem Neustart nicht mehr: `pg_ctlcluster 16 main start` (Debian/Ubuntu).
- `@roa/shared` wird aus `dist` geladen. Vor `pnpm dev`, `pnpm typecheck` und `pnpm test` einmal `pnpm build`
  oder `pnpm --filter @roa/shared build` ausführen.
- Datenbank: `pnpm db:migrate`, Testdaten mit `pnpm db:seed`. Enthält die Datenbank schon Daten, verlangt der Seed
  `pnpm db:seed -- --reset` (löscht vorher alle Daten). Mit `--reset --live` läuft das Festival gerade: Die Hauptbar hat
  eine laufende Schicht, die nächste beginnt innerhalb einer Stunde.
- Starten: `pnpm dev` (Web auf Port 5173, leitet `/api` an den Server auf Port 3000 weiter).
- Prüfen: `pnpm lint` (Biome), `pnpm typecheck`, `pnpm test`, `pnpm build`.
- E2E mit Playwright in `apps/web` (`pnpm e2e`, Profile iPhone 13 und Pixel 7). Braucht einen laufenden Server mit
  gebauter App: `pnpm build && pnpm db:seed -- --reset --live`, dann
  `PUBLIC_URL=http://localhost:3000 WEB_DIST_DIR=../web/dist pnpm --filter @roa/server start`,
  dann `pnpm --filter @roa/web e2e` (siehe `apps/web/playwright.config.ts`). Zwischen zwei vollen Läufen etwa eine
  Minute warten, sonst lehnt der Server Anmeldungen ab (10 je Minute und IP-Adresse).
- Geht curl auf lokale Adressen über einen Proxy, `NO_PROXY=127.0.0.1,localhost` voranstellen.
- Biome formatiert kein Markdown (in `biome.json` abgeschaltet).

## Geprüfte Fakten

### PWA auf iOS (Stand 02.12.2026, Ergänzungen vom 03.12.2026)

- Seit iOS/iPadOS 16.4 gibt es Web Push und die Badging API für Web-Apps auf dem Homescreen.
- Push geht nur in der Web-App, die zum Homescreen hinzugefügt wurde, nicht im Browser-Tab.
  Seit iOS 16.4 können auch andere Browser die Seite zum Homescreen hinzufügen. Sie öffnet dann unter denselben
  Bedingungen als Web-App wie aus Safari (siehe übernächster Punkt), und Push funktioniert dort
  (Apple-Doku zu Web Push, WebKit-Blog 13878).
- Die Push-Erlaubnis darf nur nach einer Nutzeraktion angefragt werden (z. B. Tippen auf „Abonnieren“).
- iOS 16.4 bis 18: Das Icon öffnet nur dann als Web-App, wenn das Manifest `display` auf
  `standalone` oder `fullscreen` setzt oder die Seite das Meta-Tag
  `<meta name="apple-mobile-web-app-capable" content="yes">` enthält. Sonst entsteht ein Homescreen-Lesezeichen,
  das (seit iOS 16.4) im Standardbrowser öffnet.
- Neu (03.12.2026): Ab iOS/iPadOS 26 öffnet jede zum Homescreen hinzugefügte Seite standardmäßig als Web-App.
  Beim Hinzufügen kann man den Schalter „Als Web-App öffnen“ abschalten.
  Belegt durch übereinstimmende Suchergebnisse von heise, iDownloadBlog und MacRumors.
  Die Originalartikel habe ich nicht selbst gelesen.
- Neu (03.12.2026): Seit iOS/iPadOS 18.4 (März 2025) gibt es „Declarative Web Push“ für Homescreen-Web-Apps.
  Die Push-Nachricht beschreibt die Benachrichtigung selbst, dafür muss kein Service Worker laufen.
  Belegt durch Suchergebnisse (WebKit-Blog, Apple WWDC25, MobiLoud). Originalseiten nicht selbst gelesen.
- Nicht unterstützt: Background Sync, Periodic Background Sync, Background Fetch,
  Web Bluetooth, Web NFC, WebUSB, Vibration.
- EU: Apple wollte Homescreen-Web-Apps mit iOS 17.4 in der EU abschalten und hat das
  im März 2024 zurückgenommen. Sie funktionieren in der EU weiter.

### App Store (Stand 02.12.2026, geprüft am 03.12.2026)

- Richtlinie 4.2 (Minimum Functionality): Eine App muss mehr bieten als eine umverpackte Website.
  Reine Webview-Hüllen scheitern häufig daran: Apple zählt „Websites served in an iOS app“ zu den häufigsten
  Prüfungsproblemen und verweist dabei auf Richtlinie 4.2. Dass „die meisten“ Webview-Apps daran scheitern,
  ist nicht belegt. Apples Transparenzbericht schlüsselt Ablehnungen nur nach Hauptabschnitten auf.
- Korrektur zum Stand vom 02.12.2026: Durch die App-Prüfung müssen jede neue App-Version und u. a. Store-Metadaten, In-App-Käufe
  und In-App-Events. Manche Angaben wie der Werbetext sind ohne neue Einreichung änderbar.
  Daten, die die App zur Laufzeit vom eigenen Server lädt (z. B. Schichtpläne), gehören nicht zur Einreichung und
  ändern sich ohne Review. Apple sagt das nicht wörtlich. Es ergibt sich aus Apples Angaben dazu, was geprüft wird,
  und aus Richtlinie 2.5.2, die nur nachgeladenen Code verbietet, der Funktionen einführt oder ändert.
  Für Schichtdaten ist die Prüfung also kein Argument gegen eine Store-App.
  Fehlerkorrekturen am App-Code während des Festivals brauchen aber eine neue, geprüfte Version. Nachgeladener
  interpretierter Code ist laut Lizenzvertrag (Abschnitt 3.3.1 B) nur in engen Grenzen erlaubt.
  Laut Apple werden typischerweise mindestens 50 % der Einreichungen in unter 24 Stunden und 90 % in unter 48 Stunden
  geprüft. Eine beschleunigte Prüfung kann man u. a. für kritische Fehlerkorrekturen oder zu einem Event beantragen.

### Engelsystem (geprüft am 03.12.2026 am Code und im Test)

- Open-Source-Schichtplanung, mit der die Chaos-Events (CCC) arbeiten. Lizenz GPL-2.0, in PHP geschrieben.
- Aktuelles Release: v3.7.1, ein Sicherheitsupdate
  (behebt GHSA-xqf6-9chw-5vg2, „Host Header Injection in Password Reset“).
  Der Release-Commit stammt vom 27.09.2026, auf GitHub veröffentlicht wurde das Release am 28.09.2026.
  v3.7.0 vom 03.03.2026 lief auf dem 39C3. Letzter Commit auf `main`: 02.12.2026.
- **Korrektur zu den Voraussetzungen:** Laut aktuellem README PHP ≥ 8.2 und MySQL ≥ 5.7.8 oder MariaDB ≥ 10.7
  (nicht mehr PHP ≥ 8.1 und MariaDB ≥ 10.2.2). Praktisch braucht v3.7.1 aber **PHP ≥ 8.4.1**, weil das Lockfile
  `symfony/mime` v8.1.7 fixiert. Das offizielle Docker-Image nutzt `php:8.5-fpm-alpine`.
- Funktionen laut engelsystem.de (sinngemäß, kein Zitat): Verwaltung von Helfern, Teams, Orten, Schichten, News und
  Meetings; Helfer in Schichten einteilen oder selbst wählen lassen; Schicht-Ansicht mit Filtern; Schicht-Import aus
  Konferenz-Fahrplänen; iCal-Export; Anwesenheits-Management; Belohnungssystem; Nachrichtensystem;
  Frage-/Antwortsystem; Team-Beschreibungen in Markdown; detailliertes Änderungslog; OAuth 2 (OpenID Connect);
  Deutsch und Englisch (erweiterbar); laut englischer Seite für ein paar Dutzend bis zu Tausenden Helfern.
- Docker-Setup laut aktuellem README: `cd docker`, `docker compose build`, `docker compose up -d`,
  dann `docker compose exec es_server bin/migrate`. Erstes Login: `admin` / `asdfasdf`, danach Passwort ändern.
- Belohnungssystem: Im Profil steht „0 von 0 Gutscheinen bekommen“ und ein „Goodie Score“.
  Gutscheine sind eine eigene, abschaltbare Funktion. Das System berechnet je Helfer die zustehenden Gutscheine
  aus beendeten Schichten (geschwänzte zählen nicht) und Arbeitseinsätzen. Die Regeln sind in der Admin-Konfiguration
  pflegbar: Startgutscheine, ein Gutschein pro x Stunden (Standard 2 h), pro x Schichten, Stichtag.
  Optional können einzelne Helfer unbegrenzt Essensgutscheine bekommen. Berechtigte (standardmäßig die Gruppen
  „Voucher Angel“ und „Shift Coordinator“) tragen ein, wie viele Gutscheine ausgegeben wurden.
  Es gibt nur einen Zähler je Helfer: keine getrennten Essens- und Getränkegutscheine und keine Gutscheinwerte.
  Das Helfer-Shirt wird getrennt verwaltet: Goodie-Typ „tshirt“ (einstellbar), Rangliste nach Goodie Score unter
  `/admin-active`, die Ausgabe wird je Helfer von Hand abgehakt (`got_goodie`). Eine automatische Regel wie
  „Shirt ab X Stunden“ gibt es nicht.
- **Handy-Test (Emulation, keine echten Geräte):** Der Ablauf für Helfer funktioniert auf iPhone-13- und Pixel-7-Profil.
  Schichtkalender und „Meine Schichten“ sind breiter als der Bildschirm. Einige Texte bleiben in der deutschen
  Oberfläche englisch. Details: [`docs/engelsystem-test/README.md`](docs/engelsystem-test/README.md).
- **Keine PWA:** kein Manifest, kein Service Worker, kein Web Push. Benachrichtigungen per E-Mail
  nur mit Zustimmung des Helfers (Häkchen bei der Registrierung, standardmäßig aus, oder später einzeln
  im Profil). Seit v3.7.1 verschickt das System ohne eingetragene App-URL gar keine Mails. Anlässe: Schicht geändert
  (Typ, Titel, Zeit oder Ort) oder gelöscht, Ein- oder Austragen durch jemand anderen (z. B. Supporter oder Admin),
  Engeltyp hinzugefügt oder bestätigt, neue oder geänderte News, neue Nachricht. Eine Erinnerung vor Schichtbeginn
  gibt es nicht. Persönlicher iCal-Feed vorhanden, am 03.12.2026 nachgeprüft: Er liefert die eingetragene Schicht.
- **API nur lesend:** Pfad `/api/v0-beta`, Beta. GET für Engeltypen, Orte, Schichttypen, News, Nutzer und
  Arbeitseinsätze; Schichten nur je Engeltyp, Ort, Schichttyp oder Nutzer. Anmeldung per API-Key.
  Standardmäßig dürfen nur die Gruppen „API“ und „Bureaucrat“ die API nutzen, normale Helfer bekommen HTTP 403.
  Für eine Helfer-App müsste man den Helfern das Recht „api“ geben (Gruppenrechte sind im Admin-Bereich änderbar)
  oder über ein Dienstkonto lesen. Eintragen geht über die API nicht.

### Ordio (geprüft am 03. und 04.12.2026)

- Kommerzieller Dienst, der Schichtplan, Zeiterfassung und eine App bündelt.
  Laut Hersteller sind Planänderungen sofort in der Mitarbeiter-App sichtbar. Nach der Veröffentlichung und bei jeder
  Änderung bekommt das Team eine Mitteilung aufs Handy. Jede Person sieht dabei nur die Schichten, die sie betreffen
  bzw. die ihre Rolle freigibt (Herstellerangabe, nicht getestet). Es gibt eine Mitarbeiter-App im App Store.
- Ordio ist laut AGB (Stand Mai 2026, § 1.2) reines SaaS ohne Recht auf eine Kopie der Software und erfüllt deshalb
  LH-NF-05 nicht. Laut § 6.1 dürfen nur „Mitarbeiter“ zugreifen: Arbeitnehmer, Auszubildende, Werkstudenten,
  Praktikanten, Leiharbeitnehmer, geringfügig Beschäftigte und regelmäßig eingebundene freie Mitarbeiter.
  Ehrenamtliche Helfer sind dort nicht genannt. Ob sie zulässig wären, ließe sich nur beim Anbieter klären.
  Die Planung von Veranstaltungen ist ein kostenpflichtiges Add-on (ab 59 € pro Standort und Monat).

## Hinweise für eine Eigenentwicklung

- Offline-fähig bauen (Service Worker). Auf dem Gelände gibt es Handyempfang, er ist aber nicht garantiert
  (LH-NF-02, Pflichtenheft Abschnitt 2).
- HTTPS ist Pflicht für Service Worker und Push.
- Helferdaten wie Telefonnummern sind personenbezogene Daten (Art. 4 Nr. 1 DSGVO). Die DSGVO gilt unabhängig davon,
  wo gehostet wird (Art. 2 Abs. 1). Self-Hosting befreit nicht von ihren Pflichten, erlaubt aber, Speicherort und
  Zugriffe selbst festzulegen (Folgerung, kein Normtext). Hostet der Auftragnehmer für den Verein, verarbeitet er die
  Daten in dessen Auftrag (Art. 4 Nr. 8). Dafür braucht es einen Vertrag zur Auftragsverarbeitung oder ein anderes
  Rechtsinstrument (Art. 28 Abs. 3), schriftlich oder elektronisch (Art. 28 Abs. 9). Wird dabei ein Hosting-Anbieter
  als weiterer Auftragsverarbeiter eingebunden, braucht das die vorherige Genehmigung des Vereins (Art. 28 Abs. 2).
- Den Helfern erklären, wie sie die PWA zum Homescreen hinzufügen, sonst bekommen sie auf iOS keinen Push.
- Schicht-Infos gehen zusätzlich per E-Mail raus, wenn Push nicht ankommt oder der Helfer im Profil wählt, sie immer
  auch per E-Mail zu bekommen (LH-F-52). Im Code (Stand 23.12.2026, `apps/server/src/modules/notify/service.ts`)
  heißt „nicht ankommt“: kein Push-Abo, vom Push-Dienst nicht angenommen, Abo gilt als unzuverlässig, keine
  Empfangsbestätigung des Geräts in der Frist oder zu wenig Zeit, um die Frist abzuwarten.
  Notfall-Einteilungen gehen immer zugleich per Push und E-Mail raus.
- Hinter einem Reverse Proxy muss `TRUST_PROXY` dessen Adresse nennen (`apps/server/.env.example`), sonst zählen
  die Anfragegrenzen alle Nutzer als eine Adresse. Standard ist nur die eigene Maschine (loopback).
- Die Migrationen wurden bis zum ersten produktiven Einsatz an Ort und Stelle geändert. Nach einer solchen Änderung
  braucht eine vorhandene Entwicklungsdatenbank `pnpm --filter @roa/server db:migrate down` und danach
  `pnpm db:migrate`.
- Funktionsideen: siehe [`docs/recherche-ist-zustand.md`](docs/recherche-ist-zustand.md), Abschnitt 3.

## Nächste Schritte

1. Offene Punkte im Lastenheft (Abschnitt 9) mit dem Nutzer bzw. Verein klären, vor allem das Festivaljahr
   (2027 oder 2028, offener Punkt 12), den Personalschlüssel und die Zeitwerte _X_.
2. Lastenheft vom Verein bestätigen lassen.
3. Push und den QR-Scanner auf echten Geräten testen (iPhone als Web-App auf dem Homescreen, Android), dazu Icon,
   Statusleiste und Abstände an Notch und Dynamic Island ([`docs/ci.md`](docs/ci.md), Abschnitte 5 und 6). Dafür braucht
   es eine HTTPS-Adresse.
4. Weitere Teile der App: Orga-Verwaltung (Schichten und Bereichsleitungen anlegen), Meldungen an Bereichsleitung und
   Orga, Besucherteil, Einteilungs-Algorithmus, Gutscheine, Chat.
5. Deployment mit Caddy und Docker.

## Technische Notizen zum Repo

- Das GitHub-Repo nutzt SHA-256 als Git-Objektformat. Ein lokales `git init` mit SHA-1 passt nicht dazu,
  also das Repo klonen statt neu initialisieren.
- Das Repo wurde am 05.12.2026 neu angelegt, wieder mit SHA-256. Die bisherigen Commits wurden mit gleichem Inhalt,
  gleicher Nachricht und gleichem Datum übernommen.
- Repos anlegen oder löschen und Branches löschen macht der Inhaber.

## Quellen

- https://www.roemersee.de/ (gelesen am 03.12.2026)
- https://helferliste.online/roemerseeopenair2026 (gelesen am 03.12.2026)
- Römersee-Besucherzahlen: https://roemersee.de/ueber-uns/,
  https://roemersee.de/wp-content/uploads/2024/08/HST_13.08.2024.jpg; Verzeichnisse:
  https://www.festivalhopper.de/festival/roemersee-open-air-2019,
  https://www.festival-alarm.com/us/Festivals-2024/Roemersee-Open-Air-Freitag-16.-August-2024-Bad-Rappenau
- https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/
- https://webkit.org/blog/16535/meet-declarative-web-push/ (nur über Suchergebnisse)
- https://developer.apple.com/videos/play/wwdc2025/235 (nur über Suchergebnisse)
- https://firt.dev/notes/pwa-ios/
- https://www.mobiloud.com/blog/progressive-web-apps-ios
- https://documentation.onesignal.com/docs/web-push-for-ios
- https://heise.de/-10749652 (nur über Suchergebnisse)
- https://www.idownloadblog.com/?p=1042117 (nur über Suchergebnisse)
- https://www.macrumors.com/how-to/save-safari-bookmark-web-app-iphone-home-screen/ (nur über Suchergebnisse)
- https://developer.apple.com/app-store/review/guidelines/
- https://www.mobiloud.com/blog/app-store-review-guidelines-webview-wrapper (bei der Prüfung am 03.12.2026 nicht abrufbar)
- https://9to5mac.com/2024/03/01/apple-home-screen-web-apps-ios-17-eu/
- https://techcrunch.com/2024/03/01/apple-reverses-decision-about-blocking-web-apps-on-iphones-in-the-eu/
- https://www.engelsystem.de/en
- https://github.com/engelsystem/engelsystem
- https://github.com/engelsystem/engelsystem/releases
- https://www.ordio.com/branchen/freizeit-kultur
- https://www.ordio.com/schichtplan
- https://www.ordio.com/mitarbeiter-app
- https://www.ordio.com/agb/ordio-agb-mai-2026.pdf
- Bei der Faktenprüfung am 03. und 04.12.2026 gelesen:
  - https://roemersee.de/lineup/, https://roemersee.de/bilder/
  - https://miz.org/de/institutionen/roemersee-open-air-i37773
    (Turnus „Alle 2 Jahre“, Seite zuletzt aktualisiert am 26.03.2026)
  - https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers
  - https://webkit.org/blog/17333/webkit-features-in-safari-26-0/
  - https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariHTMLRef/Articles/MetaTags.html
  - https://developer.apple.com/distribute/app-review/
  - https://www.apple.com/legal/app-store/transparency/2025/
  - https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information
  - https://developer.apple.com/help/app-store-connect/manage-submissions-to-app-review/overview-of-submitting-for-review
  - https://developer.apple.com/support/terms/apple-developer-program-license-agreement/
  - https://developer.apple.com/help/app-review/after-submitting-for-review/request-expedited-review
  - https://engelsystem.de/ (deutsche Seite)
  - https://engelsystem.de/doc/admin/configuration/index.html, https://engelsystem.de/doc/api/index.html
  - https://github.com/engelsystem/engelsystem/releases/tag/v3.7.1
  - https://github.com/engelsystem/engelsystem/security/advisories/GHSA-xqf6-9chw-5vg2
  - Engelsystem-Quellcode, Tag v3.7.1 (Gutscheine, Goodies, E-Mails, API)
  - https://www.ordio.com/preise
  - https://eur-lex.europa.eu/legal-content/DE/TXT/HTML/?uri=CELEX:32016R0679 (DSGVO)

## Changelog

Neueste zuerst. Jede Änderung am Repo bringt ihren Eintrag im selben Commit mit. Die Commit-Kennung eines Eintrags
wird mit der nächsten Änderung nachgetragen, weil sie vor dem Commit nicht feststeht.

- **24.12.2026** Ansicht der Bereichsleitung nach vier unabhängigen Prüfungen überarbeitet, Korrekturen am Verhalten mit
  Test. Server: durchgehend geleistete Folgeschichten ohne Lücke, ein früherer nachgereichter Scan gewinnt, „Zurücknehmen“
  stellt auch die Schicht davor wieder her (Migration `0005`), Freigaben lassen sich zurücknehmen. War die Zusage schon
  verschickt, bekommt die Person dazu eine Nachricht (Migration `0006`).
  Web-App: Scans bleiben bei Serverfehlern und mehreren Tabs erhalten, bei vollem Speicher, solange die App offen ist.
  Abgelehnte stehen mit passendem Knopf auch auf der Startseite, bis sie erledigt sind. Scheitert ein Eintrag von Hand
  ohne Verbindung, steht die Meldung sofort da, mehrere stehen untereinander. Zwei Codes im Bild, der Decoder kommt mit
  einem Update der App mit, Scanner für Querformat und große Schrift, wartende Scans bleiben höchstens 3 Tage auf dem
  Gerät. Pflichtenheft 0.3.
  `glob` für das Bauen der App auf Version 14 gehoben, weil die von `workbox-build` verlangte Version bekannte
  Schwachstellen hat.
- **23.12.2026** `0dcf6d1` Zwischenstand der Ansicht für Bereichsleitungen (LH-F-14, -30, -31, -40, -80 bis -82):
  Übersicht je Bereich mit Besetzung, Check-ins und Telefonnummern, Freigaben, QR-Scanner und Einträge von Hand. Scans
  ohne Verbindung merkt sich das Gerät und sendet sie nach. Neue Abhängigkeit `zxing-wasm` zum Lesen der Codes.
  Testdaten mit laufendem Festival (`pnpm db:seed -- --reset --live`). Der Schichtplan zeigt keine Schichten mehr, die
  schon begonnen haben.
- **23.12.2026** `c4b0370` Pull Request #2 (App-Grundgerüst) nach `main` übernommen.
- **23.12.2026** `6530708` Weitere Befunde aus der Prüfung behoben, auch ältere, jede Korrektur mit Test.
  Server: Reihenfolge der Zustellung (erst Nachrichten ohne Push-Versuch, dann die übrigen fälligen E-Mails, darin
  jeweils Notfälle zuerst), erloschene Push-Abos 90 Tage als Hash gemerkt (Migration `0004`), Push-Abo nur mit
  gültiger Sitzung, gleichzeitige Passwortwechsel und Abmeldungen, Beenden mit offenen Verbindungen, Start nur mit
  beiden VAPID-Schlüsseln oder keinem.
  Web-App: Offline-Speicher für mehrere Tabs, Nachladen nach einem Start ohne Netz, Meldung bei fehlender Verbindung auf
  allen Seiten, Wunschbereiche und Verfügbarkeit speichern nur die eigene Änderung. Pflichtenheft auf dem Stand des Codes.
- **23.12.2026** `b820eb5` Benachrichtigungen nach einer zweiten, unabhängigen Prüfung überarbeitet, jede Korrektur mit Test.
  Zustellung: Wiederholung von E-Mails bis zum Ablauf der Nachricht, Vorrang für Notfall-Einteilungen, keine E-Mail
  mehr nach einer späten Bestätigung. Konto: Anmelden, Abmelden und Passwortwechsel gleichen Push-Abo, Offline-Speicher
  und andere Tabs ab. Betrieb: `SESSION_SECRET` entfällt, mit `NODE_ENV=production` ist `SMTP_URL` Pflicht. Pflichtenheft
  auf dem Stand des Codes.
- **23.12.2026** `2d56cb2` Arbeitsregeln auf den Stand vom 23.12.2026 gebracht: Diese Datei ist die Projektdoku, jede
  Änderung trägt sich hier ein. Changelog rückwirkend ab dem 03.12.2026 angelegt.
- **23.12.2026** `3429bcc` Arbeitsregeln auf den Stand vom 22.12.2026 gebracht.
- **23.12.2026** `1f900e4` Regel: Pull Requests werden immer als Entwurf angelegt.
- **23.12.2026** `637efdb` Pflichtenheft 0.2 mit der Entscheidung vom 10.12.2026, Architektur, Datenmodell,
  Benachrichtigungen, Sicherheit und dem Stand je Anforderung.
- **23.12.2026** `eec1a98` Lastenheft 0.2 (Höchstdauer je Schicht LH-F-17, E-Mail als Ersatz für Push LH-F-52),
  `docs/ci.md` neu, README mit Einrichtung und Prüfungen, Arbeitsregeln in `.claude/CLAUDE.md`.
- **23.12.2026** `10d5256` App-Grundgerüst: Server, Web-App und gemeinsame Schemas mit Registrierung, Anmeldung,
  Schichtplan, „Meine Schichten“, Profil, QR-Code und Benachrichtigungen per Web Push und E-Mail.
  31 Befunde einer ersten Prüfung der Benachrichtigungen sind eingearbeitet.
- **05.12.2026** `61f19d7` Pull Request #1 (Projektgrundlagen) nach `main` übernommen.
- **05.12.2026** `3866587` Regel zur Commit-Identität, Hinweise zur Neuanlage des Repos.
- **05.12.2026** `88ca15c` Repo neu angelegt, `README.md`.
- **04.12.2026** `eb78a4d` Engelsystem-Test: iCal-Feed nachgeprüft, das Testskript ruft den Feed ab.
- **04.12.2026** `3a58f96` Lastenheft: Oberfläche auf Deutsch (LH-NF-07) und Gutscheine nach geleisteten Stunden
  (LH-F-41) entschieden. Regeln zu Pull Requests und Signatur.
- **03.12.2026** `fd8c240` Regel zu Commit-Nachrichten: keine zusätzlichen Zeilen.
- **03.12.2026** `d8fb789` Lastenheft 0.1 und Gerüst des Pflichtenhefts.
- **03.12.2026** `e93b3b1` Projektnotizen, Recherche zum Ist-Zustand (`docs/recherche-ist-zustand.md`) und
  Handy-Test des Engelsystems (`docs/engelsystem-test`, `tools/engelsystem-test`).
