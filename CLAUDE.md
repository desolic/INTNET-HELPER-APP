# Projekt: Helfer-App für das Römersee Open Air

Begonnen in einem claude.ai-Chat am 02.12.2026, fortgesetzt am 03.12.2026.
Es gibt noch keinen App-Code. Im Repo liegen nur Rechercheergebnisse und ein Testbericht.
Diese Datei hält fest, was recherchiert, geprüft und noch offen ist.

## Arbeitsregeln
- Antworte auf Deutsch.
- Nur belegbare Informationen, möglichst aus mehreren Quellen. Nichts erfinden, nichts zusammenreimen.
- Vor Antworten auf Sachfragen eine aktuelle Websuche machen.
- Unbelegtes ausdrücklich als unbelegt kennzeichnen.
- **Keine Namen anderer Festivals oder Apps, die als Vorbild dienen, ins Repo schreiben.** Das gilt auch für
  Commit-Nachrichten, PR-Texte, Branch-Namen und Code-Kommentare. Wunsch des Nutzers, das Repo ist öffentlich.
- Keine personenbezogenen Daten (Namen, Telefonnummern, Einladungslinks) ins Repo.
- In Commits und PRs **keine Zeile „Generated with Claude Code“**, **keine `Co-Authored-By`-Zeile** und
  **nie einen Link zum Chat bzw. zur Session**.
- Branches nach dem Schema `intnet/<thema>` benennen, nicht `claude/…`.

## Ziel
Eine Helfer- und Festival-App für das Römersee Open Air: Schichten und Infos für Helfer, Steuerung für Bereichsleitungen
und Orga, Programm und Infos für Besucher.

## Projektstand (03.12.2026)
- Auftraggeber ist der Römersee Kulturverein, Auftragnehmer der Nutzer.
- Erste Version zum Festival im **Sommer 2027**. Betrieb und Wartung mehrjährig durch den Auftragnehmer.
- Anforderungen aufgenommen: [`docs/lastenheft.md`](docs/lastenheft.md) (v0.1, Bestätigung durch den Verein steht aus).
- Pflichtenheft-Gerüst mit Bewertung der Lösungswege: [`docs/pflichtenheft.md`](docs/pflichtenheft.md).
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

## Festival: Römersee Open Air, geprüft am 03.12.2026 auf roemersee.de
- 37. Römersee Open Air, veranstaltet vom ehrenamtlichen Römersee Kulturverein, „seit 1981“.
  Ort: Villa Rustica am Römersee bei Bad Rappenau-Zimmerhof.
- „Eintritt frei, Zelten frei, Gedanken frei!“ Finanzierung über Getränke, Essen, Sponsoren und Spenden.
- 2026 fand es vom 14. bis 16. August statt (laut Helferliste). Der nächste Termin ist nicht veröffentlicht.
- Helfer bekommen Gutscheine für Essen und Trinken sowie ein Helfer-Shirt.
- Besucherzahlen nur aus Suchergebnissen, nicht selbst geprüft: etwa 3.500 (2019) und etwa 4.000 (2024).
- **Ist-Zustand:** Die Schichtpläne laufen über helferliste.online.
  2026 gab es 8 Bereiche mit 51 Schichten und 207 Plätzen, davon 135 belegt. Dazu kommt Aufbau ohne feste Schichten.
  Wie viele verschiedene Personen das waren, ist öffentlich nicht sichtbar. Beim Nutzer erfragen.
- Details: [`docs/recherche-ist-zustand.md`](docs/recherche-ist-zustand.md).

## Offene Entscheidung (noch nicht getroffen)
1. Ein fertiges Tool nutzen: eine Event-/Crew-App eines Drittanbieters, Engelsystem selbst hosten,
   Ordio als Dienst oder weiter helferliste.online
2. Eine eigene PWA entwickeln
3. Eine native App für den Store bauen

Geklärt am 03.12.2026: Auftrag für den Verein, 100–200 Helfer, Self-Hosting, keine Vorgabe zwischen Web-App und Store-App.
Laut Bewertung im Pflichtenheft erfüllt nur eine Eigenentwicklung alle Muss-Anforderungen zusammen mit dem Self-Hosting.
Das ist eine Folgerung, beschlossen ist es noch nicht.

## Empfehlung aus dem Chat (Vorschlag von Claude, nicht vom Nutzer beschlossen)
- PWA statt Store-App, oder direkt ein fertiges Tool.
- Eine Store-App nur bei NFC-Check-in, Bluetooth, zuverlässigem Push für alle,
  oder wenn sie zugleich die Besucher-App werden soll.

## Geprüfte Fakten

### PWA auf iOS (Stand 02.12.2026, Ergänzungen vom 03.12.2026)
- Seit iOS/iPadOS 16.4 gibt es Web Push und die Badging API für Web-Apps auf dem Homescreen.
- Push geht nur, wenn die Web-App zum Homescreen hinzugefügt wurde, nicht in Safari oder anderen Browsern.
- Die Push-Erlaubnis darf nur nach einer Nutzeraktion angefragt werden (z. B. Tippen auf „Abonnieren“).
- iOS 16.4 bis 18: Das Icon öffnet nur dann als Web-App, wenn das Manifest `display` auf
  `standalone` oder `fullscreen` setzt.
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

### App Store (Stand 02.12.2026)
- Richtlinie 4.2 (Minimum Functionality): Eine App muss mehr bieten als eine umverpackte Website.
  Daran scheitern die meisten Webview-Apps.
- Korrektur zum Chat: Neu durch die Prüfung muss nur geänderter App-Code. Schichtdaten vom Server
  ändern sich ohne Review. Das ist also kein Argument gegen eine Store-App.

### Engelsystem (geprüft am 03.12.2026 am Code und im Test)
- Open-Source-Schichtplanung, mit der die Chaos-Events (CCC) arbeiten. Lizenz GPL-2.0, in PHP geschrieben.
- Aktuelles Release: v3.7.1 vom 27.09.2026 (Sicherheitsupdate). v3.7.0 vom 03.03.2026 lief auf dem 39C3.
  Letzter Commit auf `main`: 02.12.2026.
- **Korrektur zu den Voraussetzungen:** Laut aktuellem README PHP ≥ 8.2 und MySQL ≥ 5.7.8 oder MariaDB ≥ 10.7
  (nicht mehr PHP ≥ 8.1 und MariaDB ≥ 10.2.2). Praktisch braucht v3.7.1 aber **PHP ≥ 8.4.1**, weil das Lockfile
  `symfony/mime` v8.1.7 fixiert. Das offizielle Docker-Image nutzt `php:8.5-fpm-alpine`.
- Funktionen laut engelsystem.de: Helfer, Teams, Räume, Schichten, News und Meetings verwalten;
  Helfer zuweisen oder selbst wählen lassen; iCal-Export; Anwesenheitsverwaltung; Belohnungssystem;
  Fragen und Antworten; Deutsch und Englisch; von ein paar Dutzend bis zu Tausenden Helfern.
- Docker-Setup laut aktuellem README: `cd docker`, `docker compose build`, `docker compose up -d`,
  dann `docker compose exec es_server bin/migrate`. Erstes Login: `admin` / `asdfasdf`, danach Passwort ändern.
- Belohnungssystem: Im Profil steht „0 von 0 Gutscheinen bekommen“ und ein „Goodie Score“.
  Gutscheine gibt es also als Begriff. Wie sie verwaltet werden, ist noch nicht geprüft.
- **Handy-Test (Emulation, keine echten Geräte):** Der Ablauf für Helfer funktioniert auf iPhone-13- und Pixel-7-Profil.
  Schichtkalender und „Meine Schichten“ sind breiter als der Bildschirm. Einige Texte bleiben in der deutschen
  Oberfläche englisch. Details: [`docs/engelsystem-test/README.md`](docs/engelsystem-test/README.md).
- **Keine PWA:** kein Manifest, kein Service Worker, kein Web Push. Benachrichtigungen per E-Mail
  (Schicht geändert oder gelöscht, News, Nachrichten). Persönlicher iCal-Feed vorhanden und getestet.
- **API v0 nur lesend** (Schichten, News, Orte, Engeltypen, Nutzer). Anmeldung per API-Key.
  Eine eigene PWA könnte darauf lesend aufsetzen, Eintragen ginge aber nicht über die API.

### Ordio (Stand 02.12.2026)
- Kommerzieller Dienst, der Schichtplan, Zeiterfassung und eine App bündelt.
  Kurzfristige Änderungen sehen alle in der App. Es gibt eine Mitarbeiter-App im App Store.

## Hinweise für eine Eigenentwicklung
- Offline-fähig bauen (Service Worker), weil der Empfang auf Festivalgeländen meist schlecht ist.
- HTTPS ist Pflicht für Service Worker und Push.
- Helferdaten wie Telefonnummern fallen unter die DSGVO. Self-Hosting hilft dabei.
- Den Helfern erklären, wie sie die PWA zum Homescreen hinzufügen, sonst bekommen sie auf iOS keinen Push.
- Funktionsideen: siehe [`docs/recherche-ist-zustand.md`](docs/recherche-ist-zustand.md), Abschnitt 3.

## Nächste Schritte
1. Offene Punkte im Lastenheft (Abschnitt 9) mit dem Nutzer bzw. Verein klären, vor allem den Personalschlüssel und die Zeitwerte *X*.
2. Lastenheft vom Verein bestätigen lassen.
3. Technische Entscheidung treffen (Pflichtenheft, Abschnitte 3 und 4), dann das Pflichtenheft ausfüllen.

## Technische Notizen zum Repo
- Das GitHub-Repo nutzt SHA-256 als Git-Objektformat. Ein lokales `git init` mit SHA-1 passt nicht dazu,
  also das Repo klonen statt neu initialisieren.

## Quellen
- https://www.roemersee.de/ (gelesen am 03.12.2026)
- https://helferliste.online/roemerseeopenair2026 (gelesen am 03.12.2026)
- Römersee-Besucherzahlen, nur über Suchergebnisse:
  https://www.festivalhopper.de/festival/roemersee-open-air,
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
- https://www.mobiloud.com/blog/app-store-review-guidelines-webview-wrapper
- https://9to5mac.com/2024/03/01/apple-home-screen-web-apps-ios-17-eu/
- https://techcrunch.com/2024/03/01/apple-reverses-decision-about-blocking-web-apps-on-iphones-in-the-eu/
- https://www.engelsystem.de/en
- https://github.com/engelsystem/engelsystem
- https://github.com/engelsystem/engelsystem/releases
- https://www.ordio.com/branchen/freizeit-kultur
