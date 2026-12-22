# Engelsystem auf dem Handy: Testbericht vom 03.12.2026

Ziel: Klären, ob das Engelsystem für die Helfer des Römersee Festivals auf dem Handy benutzbar ist.
Damit soll die offene Entscheidung (fertiges Tool, eigene PWA oder Store-App) besser begründet werden.
Nachtrag: Am 10.12.2026 hat der Auftragnehmer entschieden, die App als eigene PWA zu entwickeln.

## Kurzfassung

- Der ganze Ablauf für Helfer funktioniert in der Handy-Emulation (iPhone 13 und Pixel 7):
  registrieren, einloggen, Schichtkalender ansehen, sich eintragen, eigene Schichten ansehen.
  Es gab keine JavaScript-Fehler.
- Zwei Seiten sind breiter als der Bildschirm: der Schichtkalender und die Tabelle „Meine Schichten“.
  Dort muss man seitlich wischen. Die Knöpfe zum Austragen liegen außerhalb des sichtbaren Bereichs.
- Das Engelsystem ist **keine PWA**: kein Web-App-Manifest, kein Service Worker, kein Web Push.
  Benachrichtigt wird per E-Mail. Außerdem gibt es einen iCal-Feed mit den eigenen Schichten. Am 03.12.2026 nachgeprüft: Er liefert die eingetragene Schicht.
- Die API (`/api/v0-beta`, Beta) kann **nur lesen**. Standardmäßig dürfen sie nur die Gruppen „API“ und „Bureaucrat“
  nutzen, normale Helfer bekommen HTTP 403. Eine eigene App könnte darüber Schichten und News anzeigen, wenn die Helfer
  das Recht „api“ bekommen oder die App über ein Dienstkonto liest. Helfer eintragen kann sie nicht.
- Abweichung bei den Voraussetzungen: Laut README reicht PHP ≥ 8.2. Das Lockfile von v3.7.1 braucht aber
  PHP ≥ 8.4.1, und das offizielle Docker-Image nutzt PHP 8.5.

**Wichtige Einschränkung:** Getestet wurde mit Chromium und den Geräteprofilen von Playwright, nicht mit echtem
Safari (WebKit) und nicht auf echten Geräten. Das Profil simuliert Bildschirmgröße, User-Agent und Touch.
Ein Test auf einem echten iPhone und einem echten Android-Gerät steht noch aus.

## Testaufbau

| Punkt                     | Wert                                                                                                                                      |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Engelsystem               | v3.7.1 (Tag `2ffb80f`: Commit vom 27.09.2026, Release vom 28.09.2026; Sicherheitsupdate auf Basis der 39C3-Version v3.7.0 vom 03.03.2026) |
| Letzter Commit auf `main` | 02.12.2026, das Projekt wird also aktiv gepflegt                                                                                          |
| Server                    | PHP 8.3.6 mit eingebautem Testserver (`php -S`) und Router-Skript, MariaDB 10.11.14                                                       |
| Browser                   | Chromium über Playwright, Profile „iPhone 13“ (390×664) und „Pixel 7“ (412×839), Sprache de-DE                                            |
| Testdaten                 | 3 Engeltypen (Bar, Einlass, Auf- und Abbau), 2 Orte, 4 Schichten am 05.12.2026, je 3 Helfer benötigt                                      |

Abweichungen vom regulären Betrieb für den Testaufbau:

- **Kein Docker:** Der Test lief ohne Docker, nativ aufgesetzt nach „Local build without Docker“ aus
  `DEVELOPMENT.md`.
- **`symfony/mime` herabgestuft:** Das Lockfile von v3.7.1 fixiert `symfony/mime` v8.1.7, das PHP ≥ 8.4.1 verlangt.
  Für den Test wurde es mit `composer update symfony/mime --with-all-dependencies` auf v7.4.24 gesetzt.
  Das betrifft nur den Mailversand, und der wurde nicht getestet.
- **PHP-Testserver statt nginx/Apache:** nur für den Test geeignet, nicht für den Betrieb.

## Ergebnisse pro Seite

Gemessen wurde, ob die Seite breiter ist als der Bildschirm (`scrollWidth` > `clientWidth`).

| Schritt                        | iPhone 13 (390 px) | Pixel 7 (412 px) |
| ------------------------------ | ------------------ | ---------------- |
| Registrierung                  | passt              | passt            |
| Login und Startseite (News)    | passt              | passt            |
| Menü (Burger)                  | passt              | passt            |
| Schichtkalender `/user-shifts` | **630 px breit**   | **630 px breit** |
| Eintragen-Formular             | passt              | passt            |
| Schicht nach dem Eintragen     | passt              | passt            |
| Meine Schichten                | **668 px breit**   | **689 px breit** |

Die Rohdaten stehen in [`report.json`](report.json).

## Befunde im Einzelnen

Die Ergänzungen vom 21.12.2026 in den Befunden 5, 7 und 8 stammen aus einer Nachprüfung von v3.7.1 (Code, Doku und
einzelne API-Abrufe an der Testinstanz), nicht aus dem Handy-Testlauf.

1. **Ablauf funktioniert.** Registrierung mit Handynummer, Ankunftsdatum und Teamwahl, danach Login,
   Eintragen in eine Schicht. Die Schicht erscheint unter „Meine Schichten“.
   Der Testlauf hat nur den iCal-Link erfasst. Den Feed selbst habe ich am 03.12.2026 für beide Testnutzer abgerufen:
   HTTP 200, `text/calendar`, ein Termin „Festivalschicht (Bar Abend)“ am Ort „Bar Hauptbühne“.
   Seit dem 04.12.2026 ruft das Testskript den Feed selbst ab und schreibt das Ergebnis als `icalFeed` in `report.json`
   (`tools/engelsystem-test/mobile-test.js`, Schritt 7). Die eingecheckte [`report.json`](report.json) stammt aber noch
   aus dem Testlauf vom 03.12.2026 (laut Git-Historie seitdem unverändert, in der Datei selbst steht kein Datum).
   Sie enthält nur `icalLinks` und noch kein `icalFeed`. Mit dem erweiterten Skript wurde der Test nicht wiederholt.
2. **Schichtkalender breiter als der Bildschirm.** Jeder Ort ist eine Spalte. Mit 2 Orten war die Seite 630 px breit.
   Vermutung, nicht getestet: Mit mehr Orten wird sie noch breiter.
3. **„Meine Schichten“ breiter als der Bildschirm.** Die Spalte mit den Knöpfen Ansehen, Bearbeiten und Austragen
   erreicht man nur durch seitliches Wischen.
4. **Gemischte Sprache.** In der deutschen Oberfläche stehen einige Texte auf Englisch, z. B. „Angel“ unter
   Berechtigungen, die Spalte „Actions“ und die Legende „Other angel type needed / collides with my shifts“.
5. **Begriffe aus der CCC-Kultur.** „Engel“, „Engeltypen“, „Frag den Himmel“, „Goodie Score™“.
   Eine Einstellung zum Umbenennen gibt es nicht, einstellbar ist nur der App-Name „Engelsystem“.
   Die Texte stehen in `resources/lang/<sprache>/default.po` bzw. `additional.po`, das „™“ hängt der PHP-Code an.
   Laut Doku und Code lassen sich Übersetzungen über eine eigene Datei `config/lang/de_DE/custom.po` überschreiben.
   Weil auch Gruppennamen wie „Angel“ durch die Übersetzung laufen, ließen sich so auch die englischen Texte aus
   Befund 4 beheben (nicht getestet).
6. **Handyfeld mit Nicht-Standard-Typ.** Das Feld nutzt `type="tel-national"` (`resources/views/pages/registration.twig:238`).
   Browser behandeln unbekannte Typen als normales Textfeld. Vermutlich erscheint deshalb keine Zifferntastatur.
   Auf einem echten Gerät nicht geprüft.
7. **Keine PWA, kein Push.** Im Code gibt es kein Manifest, keinen Service Worker und kein Web Push.
   Ein Viewport-Tag ist vorhanden, die Oberfläche nutzt Bootstrap 5.
   E-Mails werden laut `config/app.php` verschickt, wenn eine Schicht geändert oder gelöscht wird,
   außerdem bei News und Nachrichten. Weitere Mails außerhalb von `config/app.php`: Ein- oder Austragen durch
   jemand anderen, Engeltyp hinzugefügt oder bestätigt, Passwort-Reset. Alle Benachrichtigungen sind Opt-in
   (standardmäßig aus), nur die angeforderte Mail zum Passwort-Reset hängt an keiner Einstellung.
   Seit v3.7.1 gehen ohne eingetragene App-URL gar keine Mails raus. Eine Erinnerung vor Schichtbeginn gibt es nicht.
8. **API nur lesend.** Die API liegt unter `/api/v0-beta` (Beta, „may change without notice“) und kann nur lesen:
   GET für Engeltypen, Orte, Schichttypen, News, Nutzer und Arbeitseinsätze. Schichten gibt es nur je Engeltyp, Ort,
   Schichttyp oder Nutzer, dazu kommen `/info` und `/openapi`. Anmeldung per persönlichem API-Key (Bearer oder Header
   `x-api-key`). Schreibende Anfragen (POST, PUT, PATCH, DELETE) scheitern: mit API-Key an der CSRF-Prüfung
   (HTTP 419 „Authentication Token Mismatch“), mit Browser-Sitzung an der API selbst (HTTP 405 „Method not implemented“).
   Standardmäßig dürfen nur die Gruppen „API“ und „Bureaucrat“ die API nutzen, normale Helfer bekommen HTTP 403.

## Screenshots (iPhone 13)

| Registrierung                                               | Menü                                       | Schichtkalender                                              |
| ----------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------ |
| ![Registrierung](screenshots/iphone13-01-registrierung.png) | ![Menü](screenshots/iphone13-04-menue.png) | ![Schichtkalender](screenshots/iphone13-05-schichtliste.png) |

| Eintragen                                                    | Meine Schichten                                                 |
| ------------------------------------------------------------ | --------------------------------------------------------------- |
| ![Eintragen](screenshots/iphone13-07-eintragen-formular.png) | ![Meine Schichten](screenshots/iphone13-09-meine-schichten.png) |

Die Screenshots zeigen die ganze Seite. Bei Schichtkalender und „Meine Schichten“ sieht man, dass die Seite breiter ist
als die Kopfzeile (= Bildschirmbreite).

## Test wiederholen

Skript und Router liegen in [`tools/engelsystem-test/`](../../tools/engelsystem-test/).

**Stand 21.12.2026:** Die Schritte beschreiben den Testlauf vom 03.12.2026. Seitdem wurde das Testskript geändert
(Abruf des iCal-Feeds am 04.12.2026, am 11.12.2026 nur umformatiert). Mit dem geänderten Skript wurden die Schritte
nicht erneut ausgeführt. Befehle und Pfade sind nur gegen `tools/engelsystem-test/` sowie README und `DEVELOPMENT.md`
des Engelsystems abgeglichen.

```bash
git clone https://github.com/engelsystem/engelsystem && cd engelsystem && git checkout v3.7.1
composer install --no-dev          # auf PHP < 8.4: vorher symfony/mime herabstufen, siehe oben
yarn install --ignore-engines && yarn build
find resources/lang/ -type f -name '*.po' -exec sh -c 'msgfmt "${1%.*}.po" -o"${1%.*}.mo"' shell {} \;
# config/config.php mit Datenbankzugang anlegen (siehe README des Engelsystems), dann:
php bin/migrate
php -S 127.0.0.1:8080 -t public /pfad/zu/tools/engelsystem-test/router.php
node /pfad/zu/tools/engelsystem-test/mobile-test.js ./shots
```

Das Router-Skript nimmt den Ordner aus dem Aufruf (`-t public`). Der Server muss deshalb im Ordner des Engelsystems starten.
Das Testskript erwartet das Engelsystem unter `http://localhost:8080` (fest eingetragen als `BASE`).
Es braucht das npm-Paket `playwright` mit Chromium (`require('playwright')`). Node sucht das Paket vom Ordner des
Skripts aus. Im Repo ist es dort nicht installiert, das muss man vorher erledigen.
Das Testskript braucht Testdaten mit einer Schicht „Bar Abend“ und einem Engeltyp mit der ID 1.
Die Testnutzer `helfer_ios` und `helfer_android` legt das Skript selbst an.
Es legt die Screenshots in `<Ausgabeordner>/iphone-13/` und `<Ausgabeordner>/pixel-7/` ab und schreibt `report.json`
in den Ausgabeordner. Die Screenshots in [`screenshots/`](screenshots/) sind daraus mit dem Gerät als Präfix umbenannt.
Erstes Admin-Login laut README des Engelsystems: `admin` / `asdfasdf`, danach Passwort ändern.

## Quellen

- https://github.com/engelsystem/engelsystem (README und DEVELOPMENT.md, gelesen am 03.12.2026)
- https://github.com/engelsystem/engelsystem/releases
- https://github.com/engelsystem/engelsystem/releases/tag/v3.7.1 und https://github.com/engelsystem/engelsystem/tags
  (Release-Datum von v3.7.1 und Commit-Datum des Tags)
- https://engelsystem.de/doc/api/index.html (API, Beta und Zugriffsrechte, gelesen am 21.12.2026)
- https://engelsystem.de/doc/admin/translation/index.html (eigene Übersetzungen über `custom.po`, gelesen am 21.12.2026)
- Code von v3.7.1: `composer.lock`, `docker/Dockerfile`, `config/routes.php`, `config/app.php`, `resources/views/`
- Code von v3.7.1 für die Ergänzungen vom 21.12.2026: `includes/mailer/shifts_mailer.php`,
  `includes/controller/user_angeltypes_controller.php`, `src/Controllers/PasswordResetController.php`,
  `src/Models/User/Settings.php`, `src/Mail/MailerServiceProvider.php`, `src/Controllers/Api/`,
  `src/Middleware/VerifyCsrfToken.php`, `src/Middleware/RequestHandler.php`, `resources/api/openapi.yml`,
  `db/migrations/2023_05_21_000000_create_api_permissions.php`, `includes/pages/admin_groups.php`,
  `src/Helpers/Translation/TranslationServiceProvider.php`, `includes/view/User_view.php`
