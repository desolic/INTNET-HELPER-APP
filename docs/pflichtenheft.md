# Pflichtenheft: Helfer- und Festival-App Römersee Open Air

|               |                                                                                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Version       | 0.3 (Entwurf)                                                                                                                                                                              |
| Stand         | 24.12.2026                                                                                                                                                                                 |
| Auftragnehmer | _(Name eintragen)_                                                                                                                                                                         |
| Auftraggeber  | Römersee Kulturverein                                                                                                                                                                      |
| Bezug         | [Lastenheft](lastenheft.md) Version 0.2                                                                                                                                                    |
| Status        | **Entwurf.** Die technische Entscheidung (Abschnitt 3) ist getroffen. Die Abschnitte 4, 5, 7, 8 und 10 beschreiben den Stand des Codes vom 24.12.2026. Die Abschnitte 6 und 11 sind offen. |

Das Pflichtenheft beschreibt, **wie** und **womit** der Auftragnehmer die Anforderungen des Lastenhefts umsetzt.
Nach DIN 69901-5 enthält es die vom Auftragnehmer erarbeiteten Realisierungsvorgaben.

Was hier als umgesetzt steht, ist am Code und an den Tests geprüft. Was nicht auf echten Geräten getestet ist,
ist so gekennzeichnet.

## 1. Zielbestimmung

Umsetzung aller Muss-Anforderungen des Lastenhefts bis zum Festival im Sommer 2027.
Soll-Anforderungen nach Möglichkeit, Kann-Anforderungen nach Absprache.
Ob das nächste Festival 2027 oder erst 2028 stattfindet, ist offen (Lastenheft, offener Punkt 12).

## 2. Einsatzumgebung

- Helfer, Bereichsleitungen und Besucher nutzen eigene Smartphones (iOS und Android), die Orga zusätzlich Desktop-Browser.
- Betrieb auf eigener Infrastruktur des Vereins oder des Auftragnehmers (LH-NF-05).
- Auf dem Gelände gibt es Handyempfang, er ist aber nicht garantiert (LH-NF-02).

## 3. Bewertung der Lösungswege

Grundlage: Prüfungen vom 02. und 03.12.2026, siehe [`engelsystem-test/README.md`](engelsystem-test/README.md) und [`recherche-ist-zustand.md`](recherche-ist-zustand.md).
Nur Geprüftes ist als Fakt eingetragen. Ungeprüftes ist als solches markiert.

| Anforderung                                                            | helferliste.online (Ist)             | Engelsystem v3.7.1                                                           | Fertige Event-/Crew-Apps (SaaS) | Eigenentwicklung           |
| ---------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------- | ------------------------------- | -------------------------- |
| Selbst eintragen und austragen (LH-F-11, -12)                          | ja (laut Listentext, nicht getestet) | ja (getestet)                                                                | je nach Anbieter                | umsetzbar                  |
| Freigabe besonderer Schichten (LH-F-14)                                | nicht geprüft                        | Engeltypen mit Einschränkung („restricted“) vorhanden, Ablauf nicht getestet | je nach Anbieter                | umsetzbar                  |
| Automatische Einteilung alle 30 Min. mit Bestätigung (LH-F-20 bis -26) | nicht geprüft                        | im Code nicht gefunden                                                       | nicht geprüft                   | umsetzbar, größter Aufwand |
| Push (LH-F-50, -51)                                                    | nicht geprüft                        | nein, nur E-Mail                                                             | je nach Anbieter                | umsetzbar (Abschnitt 4)    |
| Chat je Bereich (LH-F-61)                                              | nicht geprüft                        | nein, nur Nachrichten zwischen zwei Nutzern                                  | je nach Anbieter                | umsetzbar                  |
| Besucherteil (LH-F-70 bis -76)                                         | nein                                 | auf engelsystem.de nicht genannt                                             | je nach Anbieter                | umsetzbar                  |
| Offline (LH-NF-02)                                                     | nicht geprüft                        | nein, kein Service Worker                                                    | je nach Anbieter                | umsetzbar                  |
| Hosting beim Verein oder Auftragnehmer (LH-NF-05)                      | nein (Dienst)                        | ja (Open Source, GPL-2.0)                                                    | nein (läuft beim Anbieter)      | ja                         |

**Folgerung:** Nur eine Eigenentwicklung erfüllt alle Muss-Anforderungen zusammen mit dem Self-Hosting.

**Entscheidung des Auftragnehmers vom 10.12.2026:** Eigenentwicklung als Web-App (PWA) für alle Rollen
(Helfer, Bereichsleitung, Orga, Besucher).

Nicht gewählt wurden ein fertiges Tool (Engelsystem selbst hosten, ein Dienst mit eigener App, weiter
helferliste.online) und eine native App für den Store. Gründe und Belege:

- Auf dem iPhone gibt es Web Push nur für Web-Apps, die zum Home-Bildschirm hinzugefügt wurden (ab iOS 16.4).
  Die Helfer brauchen dafür eine Anleitung. Ob der Verein das akzeptiert, ist offen (Lastenheft, offener Punkt 21).
- Eine Store-App muss die App-Store-Richtlinie 4.2 erfüllen, und jede Fehlerkorrektur am App-Code braucht eine neue,
  geprüfte Version.
- Dass Push-Nachrichten einer Store-App zuverlässiger ankommen als Web Push, ist nicht belegt.
- Einzelheiten und Quellen stehen in `.claude/CLAUDE.md`, Abschnitt „Geprüfte Fakten“.

## 4. Systemarchitektur

### 4.1 Überblick

| Teil              | Technik                                                                                      | Ort im Repo       |
| ----------------- | -------------------------------------------------------------------------------------------- | ----------------- |
| Web-App (PWA)     | React 19, Vite, TypeScript, vite-plugin-pwa (Workbox), TanStack Query, i18next               | `apps/web`        |
| Server            | Node.js, Fastify 5, TypeScript, Kysely, nodemailer, web-push                                 | `apps/server`     |
| Gemeinsamer Code  | zod-Schemas für Eingaben, Konstanten, Zeitfunktionen (Zeitzone Europe/Berlin)                | `packages/shared` |
| Datenbank         | PostgreSQL, Schema über Migrationen in `apps/server/src/db/migrations`                       |                   |
| Betrieb (geplant) | Caddy als Reverse Proxy mit TLS, Docker. Die Dateien dafür gibt es noch nicht (Abschnitt 9). |                   |

Web-App und Schnittstelle laufen unter derselben Adresse: Der Server liefert die gebaute Web-App aus und bedient
die Schnittstelle unter `/api`. HTTPS ist Voraussetzung für Service Worker und Push.

### 4.2 Web-App

- **Eine App für alle Rollen.** Besucherseiten sind ohne Anmeldung erreichbar, der Helferbereich liegt unter
  `/helfer`, Bereichsleitung unter `/bereich`, Orga unter `/orga`.
- **Installation:** Web-App-Manifest mit `display: standalone` und Icons aus dem offiziellen Logo
  ([`ci.md`](ci.md)). Die App zeigt Angemeldeten im Helferbereich einen Hinweis, wie man sie zum Home-Bildschirm
  hinzufügt. Den eigenen Installationshinweis von Chrome unterdrückt sie nur für Angemeldete.
- **Gestaltung:** Farben, Schrift und Logo nach [`ci.md`](ci.md). Notch, Dynamic Island und Android-Aussparungen
  werden über die Safe-Area-Werte des Browsers berücksichtigt.
- **Offline (LH-NF-02):** Der Service Worker speichert die App-Hülle vorab, die App startet also ohne Netz.
  Abgerufene Daten (eigene Schichten, QR-Code, Schichtplan, Profil) liegen in IndexedDB und werden offline angezeigt.
  Von den Eingaben merkt sich die App offline nur die QR-Scans der Bereichsleitung (Abschnitt 4.5). Alle anderen
  brauchen eine Verbindung: Eintragen, Austragen, Freigeben, Check-in von Hand, Profil ändern und Abmelden. Ob das
  reicht, ist offen (Lastenheft, offener Punkt 24).
  Scheitert das Nachladen, bleiben die zuletzt geladenen Daten erhalten, auch nach einem Neustart der App. Startet die
  App ohne Netz, lädt sie nach, sobald das Gerät wieder online ist. Fehlen Daten ganz, sagt sie, dass die Verbindung
  fehlt. Mehrere offene Tabs teilen sich den Speicher: Je Abfrage bleibt der neuere Stand.
  Bei Wunschbereichen und Verfügbarkeit ersetzt der Server beim Speichern die ganze Liste. Die App holt deshalb direkt
  vorher seinen Stand und ändert darin nur, was die Person geändert hat. Sonst löschte sie, was auf einem anderen Gerät
  dazukam.
  Bei jedem Kontowechsel (Anmelden, Abmelden, Konto löschen, Ende der Sitzung auf dem Server) löscht die App den
  Speicher und die persönlichen Daten, auch in anderen offenen Tabs.
  Grenze: Der Speicher wird gedrosselt geschrieben. Die App schreibt zusätzlich sofort, wenn sie in den Hintergrund
  geht. Bei einem Neuladen direkt nach einem Abruf kam dieser Schreibvorgang im Test nicht an (Chromium und WebKit,
  je 4 Versuche).
- **Sprache (LH-NF-07):** Alle Texte liegen in `apps/web/src/i18n/de.json` und werden über i18next geladen.
  Weitere Sprachen kommen als weitere Datei dazu.

### 4.3 Server

- **Module:** `festival` (aktives Festival, Bereiche), `lead` (Ansicht der Bereichsleitung, Check-in), `auth`
  (Registrierung, Anmeldung, Passwort zurücksetzen), `me` (Profil, Verfügbarkeit, Wunschbereiche, eigene Schichten,
  QR-Code, Datenauskunft, Konto löschen), `shifts` (Schichtplan, eintragen, austragen), `push` (Push-Abos,
  Empfangsbestätigung), `notify` (Benachrichtigungen, Erinnerungen, E-Mail).
- **Ereignisse im Prozess:** Module melden Ereignisse wie „Einteilung angelegt“ oder „Einteilung beendet“.
  Das Modul `notify` macht daraus Benachrichtigungen. So bleiben die Module voneinander unabhängig.
- **Hintergrundarbeit:** Ein Zeitgeber im Serverprozess stellt Benachrichtigungen zu, plant Erinnerungen und räumt
  auf. Einen eigenen Dienst dafür gibt es nicht.
- **Eingaben** prüft der Server mit denselben zod-Schemas wie die Web-App.

### 4.4 Benachrichtigungen (LH-F-50, LH-F-52)

Ziel: Jede Schicht-Info erreicht die Person, zuerst per Push, sonst per E-Mail.

1. **Ausgang in der Datenbank.** Jede Benachrichtigung ist eine Zeile in `notification`. Ein Schlüssel je Ereignis
   verhindert doppelte Einträge. Überholte Nachrichten laufen ab: Erinnerungen mit dem Schichtbeginn, Nachrichten zu
   Einteilungen mit dem Schichtende, die Test-Benachrichtigung nach einer Stunde.
2. **Zustellung.** Der Server übernimmt fällige Zeilen einzeln und sperrt sie für 5 Minuten, damit zwei
   Serverprozesse dieselbe Zeile nicht doppelt zustellen. Zuerst kommen Nachrichten an die Reihe, für die noch kein Push
   versucht wurde, danach die übrigen fälligen E-Mails: Wiederholungen und die erste E-Mail nach Ablauf der
   Bestätigungsfrist. In beiden Gruppen haben Notfall-Einteilungen Vorrang. Ein Durchgang übernimmt höchstens 30
   Sekunden lang neue Zeilen. Danach beginnt sofort der nächste und plant dabei auch neue Erinnerungen, auch wenn sich
   hinter einem hängenden Mailserver E-Mails stauen.
3. **Push zuerst.** Die Nachricht geht per Web Push an alle Geräte der Person, auf denen Push eingeschaltet ist
   (VAPID nach RFC 8292, Verschlüsselung nach RFC 8291). Der Inhalt ist für den Push-Dienst nicht lesbar.
4. **Empfangsbestätigung.** Der Service Worker auf dem Gerät bestätigt jede Nachricht beim Server
   (`POST /api/push/ack` mit einem Token je Zustellung). Kommt bis zur Frist keine Bestätigung, geht die Nachricht
   per E-Mail raus. Die Frist beträgt 10 Minuten (`PUSH_ACK_MINUTES`, Vorschlag, mit dem Verein abzustimmen).
   Trifft die Bestätigung erst zwischen zwei Mailversuchen ein, entfällt die E-Mail, außer bei `always` und `urgent`.
5. **E-Mail.** Wann eine E-Mail rausgeht, zeigt die Tabelle unten. Der Server prüft die Gründe in dieser Reihenfolge.
   Scheitert der Versand vorübergehend, wiederholt ihn der Server nach 1, 5, 15, 30 und dann alle 60 Minuten, höchstens
   aber nach einem Viertel der Restzeit bis zum Schichtbeginn, danach bis zum Ablauf der Nachricht (mindestens nach 1
   Minute). Das geht so bis zum Ablauf. Nachrichten ohne Ablauf gibt er nach 6 Versuchen auf, ebenso eine E-Mail, die
   der Mailserver wiederholt ganz bekommen, aber nicht bestätigt hat: Sie kann jedes Mal angekommen sein. Als endgültig
   gescheitert gilt nur eine Ablehnung des Empfängers oder des Inhalts, nicht eine abgelehnte Anmeldung am Mailserver.
6. **Aufräumen.** Erledigte Benachrichtigungen werden nach 90 Tagen gelöscht.

| Grund für die E-Mail | Bedingung                                                                                                                                       |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `always`             | Die Person hat im Profil gewählt, Schicht-Infos immer auch per E-Mail zu bekommen.                                                              |
| `urgent`             | Notfall-Einteilung: Push und E-Mail gehen immer zugleich raus.                                                                                  |
| `push_not_accepted`  | Kein Gerät mit Push, oder kein Push-Dienst hat die Nachricht angenommen.                                                                        |
| `push_unreliable`    | Alle Geräte, die angenommen haben, haben die letzten zwei Nachrichten nicht bestätigt, oder ein Push-Dienst hat die Aufbewahrungsfrist gekürzt. |
| `short_notice`       | Bis zum Schichtbeginn (danach: bis zum Ablauf der Nachricht) bleibt zu wenig Zeit, um auf die Bestätigung zu warten.                            |
| `no_ack`             | Push wurde angenommen, aber bis zur Frist nicht bestätigt.                                                                                      |

**Anlässe (Stand 24.12.2026):** Erinnerung vor der eigenen Schicht (`SHIFT_REMINDER_MINUTES`, Vorschlag 120 Minuten,
Lastenheft, offener Punkt 15), Einteilung durch andere (Orga, Vorschlag, Notfall), Freigabe oder Ablehnung durch die
Bereichsleitung, Austragen durch andere, Test-Benachrichtigung aus dem Profil. Nimmt die Bereichsleitung eine Freigabe
zurück, geht die Zusage nicht mehr raus. Ist sie schon verschickt, bekommt die Person eine Nachricht, dass die
Entscheidung wieder offen ist. Was jemand selbst in der App tut, löst keine Nachricht aus. Einteilung und Austragen durch
andere kommen heute noch nicht vor, weil die Verwaltung durch die Orga fehlt. „Die Anmeldung öffnet“,
Einteilungsvorschläge (LH-F-50) und alle Nachrichten an Bereichsleitung und Orga (LH-F-51) sind offen.

Mit der Verwaltung durch die Orga kommen noch dazu:

- **„Schicht verschoben“ und „Schicht gelöscht“** (LH-F-50, kurzfristige Änderungen). Bisher plant der Server nach einer
  Verschiebung nur eine neue Erinnerung. Sie entfällt, wenn die Einteilung jünger ist als der Vorlauf vor der neuen
  Zeit oder wenn es für die neue Zeit schon einmal eine Erinnerung gab.
- **Ereignisse absichern.** Ein Ereignis wie „Einteilung angelegt“ entsteht nach dem Speichern und liegt bis zum Eintrag
  in `notification` nur im Arbeitsspeicher. Beendet sich der Server genau dazwischen, fehlt die Nachricht.
- **Push nicht hinter E-Mails warten lassen.** Der Server stellt eine Nachricht nach der anderen zu. Antwortet der
  Mailserver nicht, wartet der Push einer Nachricht, bis die Zeitlimits der E-Mails davor abgelaufen sind (Abschnitt 9).
  Bei Erinnerungen fällt das kaum ins Gewicht, bei Notfall-Einteilungen schon.

**Push-Abos:**

- Ein Abo gehört zu einem Gerät und einem Konto. Die Person schaltet Push im Profil ein und aus.
  Auf dem iPhone geht das nur in der Web-App auf dem Home-Bildschirm, die App weist darauf hin.
- Der Server nimmt nur Adressen bekannter Push-Dienste an (Liste in `apps/server/src/lib/push.ts`, änderbar über
  `PUSH_ENDPOINT_HOSTS`), damit niemand ihn Anfragen an beliebige Adressen schicken lassen kann.
- Abmelden, Passwort ändern und Passwort zurücksetzen entfernen Abos: beim Abmelden das Abo dieses Geräts, bei den
  beiden anderen alle Abos der Person. Das Gerät, auf dem die Person angemeldet bleibt, trägt sein Abo wieder ein.
- Meldet ein Push-Dienst ein Abo als erloschen (404, 410), löscht der Server es. Lehnt ein Dienst ein Abo fünfmal
  seit dem letzten Erfolg ab, während ein anderes Abo desselben Dienstes seit der ersten Ablehnung Erfolg hatte, löscht
  er es ebenfalls. Vorübergehende Fehler (429, 5xx, Netzwerk) zählen dabei nicht.
- Der Server merkt sich ein so gelöschtes Abo 90 Tage lang als Hash über Adresse und Schlüssel (`push_endpoint_gone`)
  und nimmt es nicht wieder an. Sonst trüge die App ein erloschenes Abo, das der Browser weiter ausgibt, bei jedem
  Start neu ein und zeigte Push als eingeschaltet. Für Firefox ist so ein Fall in Mozilla-Bug 1486010 gemeldet (offen,
  unbestätigt).
- Lehnt der Server ein Abo endgültig ab (Abo erloschen, Push-Dienst nicht zugelassen oder Push nicht eingerichtet),
  meldet die App es im Browser ab und zeigt Push als ausgeschaltet.

**Format der Nachricht je Push-Dienst:**

- An Apple geht das Format „Declarative Web Push“: Der Browser zeigt die Mitteilung selbst an, auch wenn der
  Service Worker nicht läuft. Mit dem Feld `mutable` ruft Safari zusätzlich den Service Worker auf, der dann
  bestätigt. WebKit liest `mutable` bis Safari 26.1 nur innerhalb von `notification`, ab Safari 26.2 außen. Der Server
  setzt deshalb beide.
- An alle anderen Dienste geht dieselbe Struktur ohne die Kennung für das Declarative-Format. Der Service Worker
  zeigt die Mitteilung an und bestätigt danach. Grund: Firefox ab Version 162 zeigt Declarative-Nachrichten selbst an,
  ohne den Service Worker aufzurufen. Die Bestätigung bliebe dort immer aus.
- Auf dem Declarative-Weg geht die Bestätigung raus, bevor die Mitteilung auf dem Bildschirm steht. Der Service
  Worker wartet darauf höchstens 3 Sekunden. „Bestätigt“ heißt dort: Der Service Worker ist auf dem Gerät gelaufen.

**Nicht getestet:** Push auf echten Geräten. Die Aussagen zu Safari und Firefox stammen aus den Versionshinweisen und
dem Quelltext der Browser (Quellen unten). Geprüft ist der Empfang im Service Worker in Chromium (Abschnitt 10).

### 4.5 QR-Code, Check-in und Schichtende (LH-F-30, LH-F-31, LH-F-40, LH-F-80 bis LH-F-82)

Jede Person hat einen persönlichen QR-Code mit einem zufälligen Token. Er lässt sich neu erzeugen und ist offline
abrufbar. Die Bereichsleitung scannt ihn in der App oder trägt Check-in und Schichtende von Hand ein, etwa wenn ein
Handy leer ist.

**Was ein Scan bedeutet**, entscheidet der Server allein nach dem Zeitpunkt
(`apps/server/src/modules/lead/attendance.ts`). Die Bereichsleitung stellt nichts ein.

- Der Check-in geht ab 60 Minuten vor Beginn (`CHECKIN_EARLY_MINUTES`) bis 15 Minuten vor dem Ende der Schicht.
- Ist die Person eingecheckt, trägt ein Scan ab 15 Minuten vor dem Ende das Schichtende ein, bis 4 Stunden danach. Kommt
  er später als 15 Minuten nach dem Ende, zählt das geplante Ende.
- Dazwischen ändert ein weiterer Scan nichts. Wer früher geht, bekommt das Schichtende über den Knopf „Geht jetzt“.
- Kommt ein älterer Scan erst später an, gilt der frühere Check-in.
- Eine Schicht dauert höchstens 2 Stunden (LH-F-17), viele Einsätze bestehen deshalb aus mehreren Schichten direkt
  hintereinander (höchstens 15 Minuten Abstand). In den letzten 15 Minuten zählt ein Scan dann als Check-in für die
  Folgeschicht und beendet die davor. Kommt er später, ist die Person durchgehend geblieben, und beide Schichten zählen
  ohne Lücke. Scannt sie erst am Ende des ganzen Einsatzes, gelten alle Schichten dazwischen als geleistet.
- Ohne Check-in lehnt der Server ein Schichtende ab. Die Bereichsleitung kann die Schicht mit „War da“ nachtragen.
- Wartet die Eintragung noch auf Freigabe, lässt sich das im Scanner nachholen. Der Scan zählt danach mit seiner
  ursprünglichen Zeit. Solange die Freigabe für die laufende Schicht fehlt, checkt ein Scan auch nicht für die nächste
  ein, außer in den letzten 15 Minuten der laufenden.

**Von Hand** geht der Check-in so früh wie mit einem Scan. Ist das Ende der Schicht davor schon eingetragen, geht er ab
60 Minuten vor Beginn. Ab 15 Minuten vor dem Ende trägt „War da“ die Schicht ab ihrem Beginn ein, und zwar bis jetzt,
ab 15 Minuten nach dem Ende bis zum geplanten Ende. „Zurücknehmen“ macht den letzten Eintrag rückgängig, auch was er an
anderen Schichten der Person geändert hat, etwa das Ende der Schicht davor. Ist dort seitdem ein neuer Eintrag
dazugekommen, muss zuerst der zurück. Ältere Scans, die erst später ankamen, gehören zum Check-in, den sie verbessern.
Ein Schichtende ohne Check-in bleibt dabei nie stehen.
Eine Freigabe lässt sich bis zum Check-in zurücknehmen, eine Ablehnung nicht. Einträge von Hand und Freigaben brauchen
eine Verbindung zum Server.

**Übersicht:** Während einer Schicht zählt als anwesend, wer eingecheckt und nicht vorzeitig gegangen ist. Wer 10
Minuten nach Beginn nicht eingecheckt ist (`CHECKIN_TOLERANCE_MINUTES`), fehlt (LH-F-31). Ist die Person laut letztem
Eintrag noch aus der Schicht davor da, steht dabei „unbestätigt“, und die Leitung kann „Ist gegangen“ oder „Einchecken“
wählen. Ohne neue Daten vom Server meldet die App niemanden neu als fehlend und nennt weiter die Zahl der Eingeteilten,
bis jemand eingecheckt oder auf dem Gerät gescannt ist. Alle Zeitwerte sind Vorschläge (Lastenheft, offener Punkt 2).

**Ohne Verbindung (LH-NF-02):** Jeder Scan geht an den Server und liegt bis zu dessen Antwort in IndexedDB. Kommt keine,
versucht es die App alle 15 Sekunden neu, solange sie offen ist, und nach einem Neustart weiter. Im Hintergrund senden
kann das iPhone nicht (kein Background Sync). Der Server nimmt Scans bis zu einem Tag an und rechnet mit ihrem Alter
statt mit der Uhr des Handys. Wird diese zwischen Scan und Senden verstellt, stimmt das Alter nicht. Einen doppelt
gesendeten Scan zählt er einmal. Den Namen zeigt der Scanner auch offline, wenn die Person in der geladenen Übersicht
steht. Lehnt der Server einen Scan ab, bleibt er mit Grund und passendem Knopf stehen, bis ihn jemand gesehen hat, auch
auf der Startseite und in der Bereichsauswahl, höchstens 2 Tage. Hat jemand den Knopf getippt, bleibt er, bis das
geklappt hat oder jemand ihn abhakt. „Freigeben“ und „War da“ erledigen alle abgelehnten Scans zur selben Eintragung.
Nach der Freigabe sendet die App sie neu, jeder zählt mit seiner eigenen Zeit. Trägt sich eine Person zwischen Scan und
Nachsenden aus, wird der Scan abgelehnt. Kann das Gerät nicht in IndexedDB schreiben, etwa bei vollem Speicher, gelten
Scans nur, solange die App offen bleibt. Einen Hinweis darauf gibt es nicht.

**Kamera:** Der Zugriff läuft über `getUserMedia`. Dass das auf dem iPhone in Web-Apps auf dem Home-Bildschirm nicht
ging, ist seit 2020 als behoben geschlossen (WebKit 185448). Bekannte Grenzen auf dem iPhone und was die App deshalb
tut:

- iOS merkt sich die Erlaubnis nicht über einen Neustart der App hinweg (WebKit 327237 und 280394, beide offen). Die
  Bereichsleitung muss die Kamera also nach jedem Start der App neu erlauben.
- Im Hintergrund liefert die Kamera kein Bild (WebKit 172200), danach kann es schwarz bleiben (310349, offen). Die App
  gibt die Kamera im Hintergrund frei und startet sie beim Zurückkehren neu. Nach mehr als 45 Sekunden wartet sie auf
  ein Tippen, sonst fragte iOS unvermittelt nach der Erlaubnis (215884). „Kamera neu starten“ steht immer im Bild.
- Nach einem Link, der in einem eigenen Fenster öffnet, kann iOS die Kamera ohne Nachfrage verweigern (332895, offen).
  In der Ansicht der Bereichsleitung gibt es keine solchen Links.
- Ein Reverse Proxy darf die Kamera nicht mit einer `Permissions-Policy` sperren.

**Decoder:** Die App liest die Codes selbst mit `zxing-wasm` 3.1.9 (MIT, enthält ZXing-C++ unter Apache-2.0). Die
Schnittstelle `BarcodeDetector` hat Safari nur hinter einem Entwicklerschalter (MDN, caniuse). Eigene Messung vom
23.12.2026, 308 echte Fotos mit genau einem QR-Code aus dem Testbestand von BoofCV, verkleinert auf 1280 Pixel:
`zxing-wasm` las 217, `qr` 168, `jsqr` 122. Mit 1080 Pixeln, wie in der App, las `zxing-wasm` 214. Gedrehte und
invertierte Codes gesondert zu suchen brachte nichts, die App lässt es weg. Gemessen wurde nicht auf Handys. Der Decoder
ist knapp 1 MB groß. Geladen und auf dem Gerät gespeichert wird er nur bei Personen, die scannen dürfen, sobald sie die
App öffnen, zusammen mit der Liste der Bereiche und der Übersicht der eigenen. Bei einem Update der App lädt der Service
Worker auf diesen Geräten den neuen Decoder vorab.

**Offen:** Die Lizenztexte der verwendeten Pakete liegen der gebauten App noch nicht bei.

**Nicht getestet:** Kamera und Scannen auf echten Geräten. Geprüft ist der Ablauf in Chromium mit einem künstlichen
Kamerabild (Abschnitt 10). Die Aussagen zum iPhone stammen aus den Fehlerberichten von WebKit (Quellen unten).

## 5. Umsetzung der Anforderungen

Stand des Codes vom 24.12.2026. „Test“ nennt den automatischen Test, der die Umsetzung prüft.
Die Tests liegen in `apps/server/test` (Server), neben dem Code in `apps/web/src` (Web-App) und in `apps/web/e2e`
(Ende-zu-Ende, `*.spec.ts`).

| LH-ID           | Stand     | Umsetzung                                                                                                                                                                                        | Test                                                        |
| --------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| LH-F-01         | umgesetzt | Registrierung mit Name, E-Mail, Telefon, T-Shirt-Größe, Geburtsjahr, Wunschbereichen, Erfahrung und Zustimmung zum Datenschutzhinweis                                                            | `auth.test.ts`, `helper-flow.spec.ts`                       |
| LH-F-02         | umgesetzt | Verfügbarkeit je Zeitfenster für Festival, Aufbau und Abbau im Profil                                                                                                                            | `me.test.ts`                                                |
| LH-F-03         | teilweise | Profil ändern, Passwort ändern, Datenauskunft herunterladen, Konto löschen. Die E-Mail-Adresse lässt sich noch nicht ändern (Abschnitt 8).                                                       | `me.test.ts`                                                |
| LH-F-10         | umgesetzt | Schichtplan nach Bereich und Tag mit freien Plätzen                                                                                                                                              | `shifts.test.ts`, `helper-flow.spec.ts`                     |
| LH-F-11, -12    | umgesetzt | Selbst eintragen und austragen                                                                                                                                                                   | `shifts.test.ts`, `helper-flow.spec.ts`                     |
| LH-F-13         | umgesetzt | „Meine Schichten“ als Startseite des Helferbereichs, offline lesbar                                                                                                                              | `helper-flow.spec.ts`                                       |
| LH-F-14         | umgesetzt | Schichten mit Freigabepflicht: Die Eintragung wartet, die Bereichsleitung gibt frei oder lehnt ab, auch nach der Schicht noch. Die Person bekommt bis zum Schichtende eine Nachricht.            | `shifts.test.ts`, `lead.test.ts`                            |
| LH-F-15         | umgesetzt | Mindestalter je Schicht, sonst je Bereich, geprüft beim Eintragen anhand des Geburtsjahrs                                                                                                        | `shifts.test.ts`                                            |
| LH-F-16         | teilweise | Verfügbarkeit für Auf- und Abbau wird erfasst. Die Planung durch die Orga fehlt noch.                                                                                                            | `me.test.ts`                                                |
| LH-F-17         | umgesetzt | Die Datenbank lässt keine Schicht über 120 Minuten zu                                                                                                                                            | `shifts.test.ts`                                            |
| LH-F-20 bis -27 | offen     | Einteilungs-Algorithmus und Personalschlüssel (Abschnitt 6)                                                                                                                                      |                                                             |
| LH-F-30         | umgesetzt | Persönlicher QR-Code und Check-in durch die Bereichsleitung, per Scan oder von Hand (Abschnitt 4.5)                                                                                              | `lead.test.ts`, `attendance.test.ts`, `lead.spec.ts`        |
| LH-F-31         | teilweise | Wer 10 Minuten nach Beginn nicht eingecheckt ist, steht in der Übersicht als „Fehlt“ (Zeitwert einstellbar, Lastenheft, offener Punkt 2). In die Einteilung fließt das erst mit Abschnitt 6 ein. | `status.test.ts`, `lead.test.ts`                            |
| LH-F-32, -33    | offen     | Meldungen der Bereichsleitung, Warnung bei Unterbesetzung                                                                                                                                        |                                                             |
| LH-F-40         | umgesetzt | Schichtende per Scan oder von Hand (Abschnitt 4.5)                                                                                                                                               | `lead.test.ts`, `attendance.test.ts`                        |
| LH-F-41         | offen     | Gutscheine. Die Zeiten von Check-in und Schichtende sind gespeichert. Frühe Check-ins und Überschneidungen zwischen Bereichen dürfen beim Zählen der Stunden keine Zeit doppelt ergeben. |                                                             |
| LH-F-50         | teilweise | Erinnerung vor der Schicht, Freigabe, Ablehnung und zurückgenommene Freigabe durch die Bereichsleitung, Test-Benachrichtigung. Die übrigen Anlässe sind vorbereitet oder offen (Abschnitt 4.4).  | `notify.test.ts`, `lead.test.ts`, `push.spec.ts`            |
| LH-F-51         | offen     | Push an Bereichsleitung und Orga                                                                                                                                                                 |                                                             |
| LH-F-52         | umgesetzt | E-Mail als Ersatz und Wahl im Profil (Abschnitt 4.4)                                                                                                                                             | `notify.test.ts`, `push.test.ts`                            |
| LH-F-60 bis -62 | offen     | News, Chat, Infos für Helfer. Tabellen für News und Infoseiten sind angelegt.                                                                                                                    |                                                             |
| LH-F-70 bis -76 | offen     | Besucherteil. Tabellen für Bühnen, Auftritte, Bars, Öffnungszeiten und Getränke sind angelegt, die Seiten sind Platzhalter.                                                                      |                                                             |
| LH-F-80         | umgesetzt | Übersicht je Bereich: laufende, nächste, spätere und vergangene Schichten mit Besetzung, Check-ins und Telefonnummern                                                                            | `lead.test.ts`, `LeadPages.test.tsx`, `lead.spec.ts`        |
| LH-F-81         | teilweise | Freigaben. Vorschläge und Meldungen kommen mit LH-F-24, -32 und -33.                                                                                                                             | `lead.test.ts`, `LeadPages.test.tsx`                        |
| LH-F-82         | umgesetzt | Scanner für Check-in und Schichtende (Abschnitt 4.5), auf echten Geräten noch nicht getestet                                                                                                     | `lead.test.ts`, `LeadPages.test.tsx`, `lead.spec.ts`        |
| LH-F-90 bis -95 | offen     | Verwaltung durch die Orga (Platzhalter). Die Datenbank kennt mehrere Festivaljahre, genau eines ist aktiv.                                                                                       |                                                             |
| LH-NF-01        | teilweise | PWA mit Installationshinweis und Safe Areas. Beides nur in der Emulation „Pixel 7“ geprüft, nicht auf echten Geräten.                                                                            | `account.spec.ts`, `safe-area.spec.ts`                      |
| LH-NF-02        | teilweise | Lesen offline, von den Eingaben nur die QR-Scans der Bereichsleitung (Abschnitte 4.2 und 4.5)                                                                                                    | `helper-flow.spec.ts`, `lead.spec.ts`, `scan-queue.test.ts` |
| LH-NF-03        | offen     | Lasttest steht aus                                                                                                                                                                               |                                                             |
| LH-NF-04        | teilweise | Siehe Abschnitt 8                                                                                                                                                                                | `me.test.ts`, `lead.test.ts`                                |
| LH-NF-05        | teilweise | Alle Teile sind selbst betreibbar. Die Dateien für den Betrieb fehlen noch (Abschnitt 9). Web Push läuft technisch bedingt über die Dienste der Browser-Hersteller.                              |                                                             |
| LH-NF-06        | teilweise | Helfer, Bereichsleitung je Bereich, Orga. Die Bereichsleitung sieht nur ihre Bereiche, die Orga alle. Die Verwaltung durch die Orga fehlt noch.                                                  | `lead.test.ts`                                              |
| LH-NF-07        | umgesetzt | Oberfläche auf Deutsch, Texte in einer Sprachdatei                                                                                                                                               |                                                             |
| LH-NF-08, -09   | offen     | Abschnitt 9                                                                                                                                                                                      |                                                             |

## 6. Einteilungs-Algorithmus

_Offen. Hängt am Personalschlüssel (Lastenheft, offener Punkt 1)._ Zu klären:

- Ziel und Nebenbedingungen formal festlegen: Vorrang hat die Besetzung der nächsten Schichten (LH-F-21), danach die Kriterien aus LH-F-22.
- Takt alle 30 Minuten (LH-F-20). Wie verhält er sich bei kurzfristigen Änderungen zwischen zwei Läufen?
- Ablauf: Vorschlag, Bestätigung, Eskalation, Annahme oder Ablehnung, Notfall-Einteilung (LH-F-24 bis -26).
- Nachvollziehbarkeit: Warum wurde wer vorgeschlagen?

Vorbereitet ist: Eine Einteilung trägt ihre Herkunft (`self`, `proposal`, `emergency`, `orga`) und ihren Status
(`pending_approval`, `confirmed`, `cancelled`). Eine Schicht hat neben den Plätzen ein Feld für den Sollwert.

## 7. Datenmodell

PostgreSQL, Zeitangaben als `timestamptz`. Die Migrationen `0001` bis `0006` legen diese Tabellen an:

| Tabelle                                               | Inhalt                                                                                                                                                            | Genutzt    |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `festival`                                            | Festivaljahr mit Beginn und Ende, genau eines ist aktiv                                                                                                           | ja         |
| `app_user`                                            | Konto: E-Mail, Passwort-Hash, Name, Telefon, T-Shirt-Größe, Geburtsjahr, Erfahrung, Orga-Kennzeichen, QR-Token, E-Mail-Wahl                                       | ja         |
| `user_session`, `password_reset`                      | Sitzungen und Links zum Zurücksetzen, jeweils nur als Hash des Tokens                                                                                             | ja         |
| `area`, `area_lead`, `area_preference`                | Bereiche mit Mindestalter, Bereichsleitungen, Wunschbereiche der Helfer                                                                                           | ja         |
| `shift`                                               | Schicht mit Art (regulär, Aufbau, Abbau), Zeit, Plätzen, Sollwert, Mindestalter, Freigabepflicht; höchstens 120 Minuten                                           | ja         |
| `shift_assignment`                                    | Einteilung einer Person mit Status, Herkunft, Check-in und Schichtende; je Schicht und Person höchstens eine aktive                                               | ja         |
| `availability`                                        | Verfügbarkeit je Zeitfenster für Festival, Aufbau, Abbau                                                                                                          | ja         |
| `notification`                                        | Ausgang der Benachrichtigungen mit Ergebnis für Push und E-Mail (Abschnitt 4.4)                                                                                   | ja         |
| `push_subscription`, `push_delivery`                  | Push-Abo je Gerät; je Benachrichtigung und Gerät eine Zustellung mit Status und Zeitpunkt der Bestätigung                                                         | ja         |
| `push_endpoint_gone`                                  | Hashes erloschener Push-Abos, 90 Tage lang (Abschnitt 4.4)                                                                                                        | ja         |
| `scan_event`                                          | Verarbeitete Scans mit der Kennung vom Gerät, damit ein doppelt gesendeter nur einmal zählt, und alle Einträge mit den Zeiten davor zum Zurücknehmen; 7 Tage lang | ja         |
| `news`, `info_page`                                   | News mit Zielgruppe, Infoseiten für Besucher und Helfer                                                                                                           | noch nicht |
| `stage`, `performance`, `bar`, `bar_opening`, `drink` | Bühnen, Auftritte, Bars, Öffnungszeiten, Getränkekarte                                                                                                            | noch nicht |

Für Personalschlüssel, Einteilungsvorschläge, Gutscheine und Chat gibt es noch keine Tabellen.

## 8. Datenschutz und Sicherheit

**Umgesetzt (Stand 24.12.2026):**

- Passwörter als Argon2id-Hash, Mindestlänge 10 Zeichen.
- Sitzung als Cookie (`HttpOnly`, `SameSite=Lax`, mit HTTPS `Secure`), Laufzeit 180 Tage. Sie verlängert sich bei
  Nutzung, höchstens einmal je Stunde, Datenbank und Cookie zusammen. Die Datenbank speichert nur den Hash des
  Sitzungs-Tokens.
- Ein neues Passwort beendet die Sitzungen auf anderen Geräten und entwertet alle offenen Links zum Zurücksetzen. Eine
  Anmeldung, ein Passwortwechsel oder eine Kontolöschung mit dem alten Passwort scheitert auch dann, wenn die Anfrage
  gleichzeitig läuft. Ein Push-Abo trägt der Server nur ein, wenn die Sitzung in dem Moment noch gilt.
- Schreibende Anfragen nur vom eigenen Origin und nur als JSON. Sicherheits-Header mit Content Security Policy.
- Anfragegrenzen für Anmeldung, Registrierung, Passwort-Links, Push und Test-Benachrichtigung. Ohne Anmeldung zählen
  sie je IP-Adresse, mit Anmeldung je Konto. Hinter einem Proxy vertraut der Server dessen Angabe der Client-Adresse
  nur, wenn der Proxy in `TRUST_PROXY` eingetragen ist. Die Test-Benachrichtigung ist zusätzlich auf 60 in 10 Minuten
  je IP-Adresse begrenzt, solange E-Mail-Adressen nicht bestätigt werden.
- Antworten der Schnittstelle tragen `Cache-Control: no-store`.
- Das Protokoll nennt Anfragen ohne den Abfrageteil der Adresse (dort steht beim Zurücksetzen der Link) und Fehler des
  Mailservers ohne E-Mail-Adressen.
- Bereichsleitungen sehen nur ihre eigenen Bereiche, die Orga sieht alle (LH-NF-06). Telefonnummern zeigt die Übersicht
  nur bei bestätigten Einteilungen im Bereich und bis 4 Stunden nach der Schicht, Angaben zur Erfahrung nur, solange die
  Eintragung auf Freigabe wartet. Das folgt dem Vorschlag im Lastenheft, offener Punkt 23, und ist noch zu bestätigen.
- Den Bereich speichert das Gerät der Bereichsleitung höchstens 2 Tage und ohne Angaben zur Erfahrung. Er
  verschwindet, sobald die App erfährt, dass die Person den Bereich nicht mehr leitet, und beim Kontowechsel. Wartende
  Scans bleiben, bis der Server sie bekommen hat, längstens 3 Tage nach dem Scannen, abgelehnte höchstens 2 Tage. Beim
  Abmelden löscht die App beide, bei wartenden erst nach Rückfrage. Lehnt der Server einen Scan ab, weil die Person den
  Bereich nicht mehr leitet, löscht die App dessen QR-Inhalt.
- Zum Erkennen einer Person ohne Verbindung bekommt das Gerät einen Hash ihres QR-Codes. Aus ihm lässt sich der Code
  nicht berechnen: Das Token ist zufällig und 144 Bit lang.
- Datenauskunft als Download im Profil und Löschen des Kontos mit allen zugehörigen Daten (LH-F-03).
- Zustimmung zum Datenschutzhinweis bei der Registrierung, mit Zeitpunkt gespeichert.
- E-Mails enthalten keine Texte, die Nutzer frei eingeben können. Die Anrede nennt deshalb keinen Namen.
- Push: Der Inhalt ist verschlüsselt (RFC 8291). Der Push-Dienst des Browser-Herstellers sieht die Adresse des
  Abos und Zeitpunkt und Größe der Nachricht, nicht den Text.

**Offen:**

- Verzeichnis der Verarbeitungstätigkeiten, Rechtsgrundlagen, Texte für Datenschutzhinweis und Impressum
- Vertrag zur Auftragsverarbeitung zwischen Verein und Auftragnehmer (Art. 28 DSGVO)
- Löschkonzept (Lastenheft, offener Punkt 10). Bisher festgelegt: Benachrichtigungen und Hashes
  erloschener Push-Abos 90 Tage, Einträge zu Check-in und Schichtende (`scan_event`) 7 Tage.
- E-Mail-Adresse bei der Registrierung bestätigen lassen. Bisher wird sie nicht geprüft.
- E-Mail-Adresse im Profil ändern (LH-F-03). Das kommt zusammen mit der Bestätigung: Mit einem Tippfehler in der neuen
  Adresse gingen sonst Schicht-Infos und Passwort-Links ins Leere.
- Liste der Geräte mit Push im Profil, um einzelne Geräte zu entfernen. Bisher zeigt das Profil nur die Anzahl.
- Nach einem Wechsel der VAPID-Schlüssel müssen alle Helfer Push neu einschalten. Die App meldet das alte Abo ab,
  abonniert aber nicht von selbst neu.

## 9. Betrieb und Wartung

Der Auftragnehmer betreibt und wartet die App mehrjährig (LH-NF-08).
Updates, Backups, Monitoring während des Festivals, Erreichbarkeit und die Zielwerte für die Verfügbarkeit (LH-NF-09)
sind offen. Die Dateien für Caddy und Docker gibt es noch nicht.

**Einstellungen** stehen in `apps/server/.env.example`. Für den Betrieb wichtig:

- `NODE_ENV=production`: Dann startet der Server ohne `SMTP_URL` nicht. Das gilt auch für `pnpm db:migrate`. Fehlt
  `NODE_ENV`, warnt er beim Start, wenn `PUBLIC_URL` mit https beginnt und `SMTP_URL` fehlt.
- `PUBLIC_URL`: die öffentliche HTTPS-Adresse. Daran hängen Cookie, Origin-Prüfung und Links in E-Mails.
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`: Schlüssel und Kontakt für Web Push. Die Schlüssel nach dem
  Start nicht mehr ändern, sonst werden alle Push-Abos ungültig. Der Server muss die Push-Dienste über HTTPS erreichen.
  Er prüft beim Start, ob beide Schlüssel da sind und zusammengehören, und startet sonst nicht. Ohne beide läuft er
  ohne Push.
- `SMTP_URL`, `MAIL_FROM`: Mailversand. Ohne `SMTP_URL` schreibt der Server Mails nur ins Log.
- `TRUST_PROXY`: Adresse des Reverse Proxy.

**Beim Einrichten und im Betrieb beachten:**

- Beim Beenden stellt der Server nur die laufende Benachrichtigung fertig zu, den Rest übernimmt der nächste Start.
  Bei hängendem Mailserver kann das über eine Minute dauern (Push bis 15 Sekunden, dazu die Zeitlimits für E-Mails
  unten). Die Stoppfrist in Docker entsprechend setzen. Endet der Prozess vorher, holt der nächste die Nachricht nach
  Ablauf der Sperre von 5 Minuten nach. Push oder E-Mail können dann doppelt ankommen.
  Anfragen, die beim Beenden laufen, beantwortet der Server noch. Nach 5 Sekunden trennt er alle Verbindungen, die dann
  noch offen sind.
- Ein Zugriffsprotokoll des Reverse Proxy ohne den Abfrageteil der Adresse führen, sonst stehen dort die Links zum
  Zurücksetzen des Passworts.
- Alle Personen abmelden: `delete from user_session` in der Datenbank, bei Bedarf auch `delete from push_subscription`.
  Einen geheimen Schlüssel für Sitzungen gibt es nicht.
- Bricht die Verbindung zur Datenbank ab, z. B. bei einem Neustart von PostgreSQL, läuft der Server weiter und verbindet
  sich neu.

**E-Mail-Versand** (Recherche vom Dezember 2026, Quellen unten):

- Versand über das Postfach bzw. den Mailserver des Vereins mit eigener Absenderadresse, nicht über einen neuen
  eigenen Mailserver. Neue Adressen ohne Vorgeschichte haben bei Outlook.com eher Zustellprobleme, T-Online empfiehlt
  für Cloud-Systeme ausdrücklich ein SMTP-Relay. Dass ein Relay allgemein besser zustellt, ist nicht belegt.
- Für die Absender-Domain SPF, DKIM und DMARC einrichten, mit passender Domain im Absender. Gmail verlangt von allen
  Absendern SPF oder DKIM, Google empfiehlt allen alle drei. Mit 100–200 Helfern bleibt die App weit unter den
  Schwellen für Massenversender (5.000 Nachrichten am Tag).
- Einlieferung verschlüsselt: Port 465 (RFC 8314) oder Port 587 mit erzwungenem STARTTLS. Manche Hosting-Anbieter
  sperren ausgehend die Ports 25 und 465.
- Eine Nachricht je Empfänger, kein Sammelversand über BCC.
- Zeitlimits im Server: Verbindungsaufbau und Begrüßung je 15 Sekunden, Leerlauf 60 Sekunden. Das ist kürzer als
  RFC 5321 empfiehlt, damit ein hängender Mailserver die Zustellung nicht blockiert. Im Grenzfall kann dadurch eine
  E-Mail mehrfach ankommen (Abschnitt 4.4, Punkt 5).

## 10. Test und Abnahme

Grundlage sind die Abnahmekriterien in Lastenheft Abschnitt 8. Der Testplan für die Abnahme ist offen.

**Automatische Tests (Stand 24.12.2026):**

- Server: Vitest gegen eine eigene PostgreSQL-Testdatenbank (`apps/server/test`). Push-Dienste und Mailversand sind
  durch Attrappen ersetzt. Die Verschlüsselung der Push-Nachricht wird mit einem echten Entschlüsselungslauf geprüft.
- Gemeinsamer Code und Web-App: Vitest (`packages/shared/src`, `apps/web/src`).
- Ende-zu-Ende: Playwright gegen den gebauten Server mit Testdaten (`apps/web/e2e`), Profile „iPhone 13“ (WebKit),
  „Pixel 7“ (Chromium) und „push“ (Chromium mit erlaubten Mitteilungen). Auf „iPhone 13“ und „Pixel 7“ laufen der
  Ablauf für Helfer mit Verbindung und das Abmelden mit und ohne Verbindung. Nur im Profil „Pixel 7“: Offline-Anzeige,
  Nachladen nach einem Start ohne Netz, Neustart bei nicht erreichbarem Server, Safe Areas, Kontowechsel über zwei Tabs
  samt Offline-Speicher, eine vom Server beendete Sitzung, die Statusmeldung zu Push, der Installationshinweis und die
  Ansicht der Bereichsleitung. Dabei scannt der Test einen echten QR-Code über ein künstliches Kamerabild, mit und ohne
  Verbindung. Er braucht frische Testdaten mit laufendem Festival (`pnpm db:seed -- --reset --live`). Nur im Profil
  „push“: Empfang und Anzeige im Service Worker und die Push-Einstellungen bei erlaubten Mitteilungen.
- Befehle: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm --filter @roa/web e2e` (siehe README).
- Letzter Lauf am 24.12.2026: Lint und Typprüfung ohne Fehler, 754 Tests bestanden (gemeinsamer Code 9, Web-App 421,
  Server 324). Ende-zu-Ende 16 von 16 bestanden in den Profilen „Pixel 7“ und „push“. Das Profil „iPhone 13“ (WebKit)
  lief an diesem Tag nicht, zuletzt am 21.12.2026.
- Eine Prüfung der Benachrichtigungen im Dezember 2026 ergab 31 Befunde zu Sicherheit, Zustellung und Web-App. Eine
  zweite, unabhängige Prüfung hat 27 davon als behoben bestätigt und 4 als teilweise behoben. Sie fand rund 50 weitere
  Punkte, auch in den Korrekturen selbst. Drei weitere Durchgänge haben die Korrekturen geprüft und noch einmal rund 30
  meist kleinere Punkte gefunden. Alle bestätigten Punkte sind behoben, außer den in Abschnitt 4.4 als offen genannten
  und einem kurzen Anzeigefehler bei der Zahl der Geräte im Profil.
- Die Ansicht der Bereichsleitung wurde am 23. und 24.12.2026 viermal unabhängig geprüft, in den letzten beiden
  Runden nur noch die Korrekturen. Die Runden ergaben rund 50, 33, 19 und 7 Meldungen, mehrere davon doppelt. Alles
  Bestätigte ist behoben, außer diesen Punkten mit geringer Auswirkung:
  - Kann das Gerät Scans nicht speichern, sagt die App das nicht (Abschnitt 4.5).
  - Nimmt jemand einen Eintrag in der Liste unter der Kamera zurück, steht oben bis zum nächsten Scan weiter das alte
    Ergebnis.
  - Wechselt eine Person zwischen zwei Bereichen, können sich ihre Zeiten überschneiden. Bei den geleisteten Stunden
    (LH-F-41) darf diese Zeit nicht doppelt zählen.

**Nicht durch Tests abgedeckt:**

- Echte Geräte. Die Emulation ersetzt sie nicht. Zu prüfen sind vor allem: Installation auf dem Home-Bildschirm,
  Push auf dem iPhone (iOS 18 und iOS 26) und auf Android, Kamera und Scannen auf beiden, auch bei Sonne und Dunkelheit,
  Firefox, das Verhalten ohne Empfang auf dem Gelände.
- Last (LH-NF-03).
- Zustellung echter E-Mails an die großen Postfach-Anbieter.

## 11. Zeitplan bis Sommer 2027

_Offen._ Abhängig von Festivaldatum und Anmeldestart (Lastenheft, offener Punkt 12).

## Quellen

Zu Abschnitt 4.4, gelesen am 21.12.2026:

- Web Push: RFC 8030, RFC 8291, RFC 8292; Push API des W3C: https://w3c.github.io/push-api/
- Declarative Web Push in Safari: https://webkit.org/blog/16535/meet-declarative-web-push/,
  https://developer.apple.com/documentation/safari-release-notes/safari-18_4-release-notes
- `mutable` in Safari 26.2: https://developer.apple.com/documentation/safari-release-notes/safari-26_2-release-notes
- Declarative Web Push in Firefox 162: https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/162
- Abmelden eines Abos bei Apple: https://bugs.webkit.org/show_bug.cgi?id=249766
- Erloschenes Abo in Firefox (gelesen am 23.12.2026): https://bugzilla.mozilla.org/show_bug.cgi?id=1486010

Zu Abschnitt 4.5, gelesen am 23.12.2026:

- Kamera in Web-Apps auf dem iPhone: Fehlerberichte 185448, 172200, 215884, 280394, 310349, 327237 und 332895 unter
  https://bugs.webkit.org/show_bug.cgi?id= mit der jeweiligen Nummer. Mehrere davon sind Berichte einzelner Nutzer.
- `BarcodeDetector`: https://github.com/mdn/browser-compat-data, https://caniuse.com/mdn-api_barcodedetector
- Decoder: https://www.npmjs.com/package/zxing-wasm, https://github.com/zxing-cpp/zxing-cpp
- Fotos der Messung: https://boofcv.org/index.php?title=Performance:QrCode,
  https://boofcv.org/notwiki/regression/fiducial/qrcodes_v3.zip

Zu Abschnitt 9, E-Mail-Versand:

- https://support.google.com/a/answer/81126, https://support.google.com/a/answer/14229414
- https://substrate.office.com/ip-domain-management-snds/Postmaster/Troubleshooting
- https://postmaster.t-online.de/
- https://www.rfc-editor.org/rfc/rfc8314.txt, https://www.rfc-editor.org/rfc/rfc5321.txt
- https://docs.hetzner.com/cloud/servers/faq/
- https://raw.githubusercontent.com/rspamd/rspamd/master/rules/regexp/headers.lua
