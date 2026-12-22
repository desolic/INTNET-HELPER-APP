# Corporate Identity (CI) des Römersee Open Air und Umsetzung in der App

Stand: 21.12.2026 (begonnen am 11.12.2026). Quelle ist die Website [roemersee.de](https://roemersee.de/). Ausgewertet wurden der Quelltext
(WordPress mit dem Theme „Twenty Twenty-Five“ und eigener Farbpalette) und die im Browser berechneten Stile.
Ein Gestaltungshandbuch des Vereins liegt nicht vor. Was hier steht, ist aus der Website abgelesen.

## 1. Logo

|                            |                                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Motiv                      | Runder Stempel, schwarz-weiß: Fisch in der Mitte, rundherum „RÖMERSEE“ und „OPEN-AIR“                                                      |
| Datei auf der Website      | https://roemersee.de/wp-content/uploads/2024/02/fischroa600.png                                                                            |
| Format                     | PNG, 600 × 600 px, RGBA, Ecken außerhalb des Kreises transparent                                                                           |
| Farbe                      | Fast-Schwarz `#1f1d21` auf Weiß                                                                                                            |
| Verwendung auf der Website | Logo in der Kopfzeile, Favicon (32 und 192 px), Apple-Touch-Icon, Vorschaubild (`og:image`)                                                |
| Im Repo                    | [`apps/web/brand/logo-roemersee-600.png`](../apps/web/brand/logo-roemersee-600.png), unverändert übernommen (SHA-256 `f4c64018…a98bf7cff`) |

Das Logo wird auf Anweisung vom 11.12.2026 als App-Icon verwendet. Ob der Verein die Nutzung in der App und im
öffentlichen Repo freigibt, ist **noch zu bestätigen**.

### Abgeleitete Icons

Das Skript [`apps/web/scripts/render-icons.mjs`](../apps/web/scripts/render-icons.mjs) erzeugt alle Icons aus dem Logo
(`pnpm --filter @roa/web icons`). Das Logo selbst wird dabei nicht verändert, nur skaliert und auf einen Hintergrund gelegt.

| Datei                          | Größe     | Hintergrund | Logo-Anteil | Zweck                                                                  |
| ------------------------------ | --------- | ----------- | ----------- | ---------------------------------------------------------------------- |
| `favicon-32.png`               | 32 × 32   | transparent | 100 %       | Browser-Tab                                                            |
| `icon-192.png`, `icon-512.png` | 192, 512  | transparent | 100 %       | Manifest `purpose: any`, Kopfzeile der App                             |
| `icon-maskable-512.png`        | 512       | Weiß        | 78 %        | Manifest `purpose: maskable` (Android schneidet das Icon in eine Form) |
| `apple-touch-icon.png`         | 180 × 180 | Weiß        | 86 %        | Home-Bildschirm auf iPhone und iPad                                    |

### Prüfung gegen die Vorgaben (Stand 21.12.2026)

- **Maskierbares Icon:** Die Manifest-Spezifikation des W3C (Editor's Draft) legt die sichere Zone als Kreis in der
  Bildmitte fest, mit einem Radius von 2/5 der Kantenlänge, also 80 % Durchmesser. Das Logo liegt mit 78 % darin.
  Der Hintergrund ist deckend, weil die Spezifikation von Transparenz in maskierbaren Icons abrät.
- **Getrennte Einträge:** `any` und `maskable` stehen als eigene Einträge im Manifest, nicht als `any maskable`.
  Der Fachartikel von web.dev rät von der Kombination ab, weil das Logo als `any`-Icon dann unnötig klein wird.
  Die `any`-Icons behalten die transparenten Ecken und haben keinen Zusatzrand.
- **Größen 192 und 512:** Sie stammen von Google (web.dev), die Spezifikation empfiehlt keine Größen.
- **Apple-Touch-Icon:** Apples eigene Beschreibung ist archiviert (Stand 2016) und nennt 180 × 180 für das iPhone.
  Die App verlinkt genau eine Datei. Laut WebKit hat ein vorhandenes Apple-Touch-Icon auf iOS Vorrang vor den
  Manifest-Icons. `maskable` wertet iOS nicht aus (firt.dev, Stand 13.10.2026).
- **Deckender Hintergrund auf iOS:** Wie iOS transparente Flächen im Icon füllt, hat Apple nicht dokumentiert.
  Berichte aus Foren und dem WebKit-Bugtracker nennen Schwarz. Deshalb liegt das Logo auf Weiß.
- **Logo-Anteil 86 % im Apple-Touch-Icon:** Dafür gibt es keine aktuelle Vorgabe von Apple. Der Wert ist eine eigene
  Festlegung und auf einem echten Gerät zu prüfen.
- **Unbelegt:** Wie iOS das Icon einer Web-App in den Darstellungen „Dunkel“, „Getönt“ und „Klar“ zeigt, ist nicht
  dokumentiert. Laut einem Forenbericht zu iOS 18 bleibt das Icon auf dem Home-Bildschirm im dunklen Modus hell.
- **Unbelegt:** Ob Android das Icon bei eingeschalteten „Themed Icons“ umfärbt. Android färbt seit Android 16 QPR 2
  Icons ohne eigene Monochrom-Fassung automatisch ein. Ob das auch für installierte Web-Apps gilt, ist nicht belegt.

## 2. Farben

Die Website definiert die Farben als WordPress-Palette (`--wp--preset--color--…`). Genutzt werden vor allem diese:

| Name auf der Website | Wert      | Verwendung auf der Website                                                                                     | Verwendung in der App                                              |
| -------------------- | --------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| contrast             | `#111111` | Schrift, Buttons (Pillenform), dunkle Abschnitte                                                               | Schrift, Hauptbuttons, Kopfzeile, Navigationsleiste, `theme_color` |
| base                 | `#ffffff` | Seitenhintergrund, Schrift auf Dunkel                                                                          | Karten, Schrift auf Dunkel                                         |
| accent-5             | `#fbfaf3` | (in der Palette, gebrochenes Weiß)                                                                             | Seitenhintergrund                                                  |
| accent-4 (Koralle)   | `#ff7279` | Überschrift „Hallo!“, Abschnitt „Helfer:innen gesucht“, Schrift auf schwarzen Buttons, Fokusrahmen der Buttons | aktiver Menüpunkt, Unterstrich des aktiven Tabs, „Voll“, Fehler    |
| accent-1 (Gelb)      | `#fff38b` | Abschnitt „Sponsoren“, Cookie-Hinweis, Menü-Button                                                             | Offline-Hinweis, „wartet auf Freigabe“, Fokusrahmen auf Dunkel     |
| accent-3 (Mint)      | `#70ffe0` | Linkfarbe in dunklen Abschnitten                                                                               | „Plätze frei“, Erfolg, Links im Dunkelmodus                        |
| accent-2 (Violett)   | `#db79ff` | ein farbiger Abschnitt                                                                                         | Info-Hinweise, Hinweis auf ein App-Update                          |

Die übrigen Palettenfarben sind WordPress-Standardfarben. Auf der Startseite kommen sie nur vereinzelt vor
(z. B. `vivid-red` an einer Stelle).

### Kontraste (WCAG 2.2)

Gerechnet mit der Formel für die relative Leuchtdichte aus WCAG 2.2. Für Text gelten mindestens 4,5 : 1
([SC 1.4.3](https://www.w3.org/TR/WCAG22/#contrast-minimum)), für Bedienelemente und Fokusrahmen 3 : 1
([SC 1.4.11](https://www.w3.org/TR/WCAG22/#non-text-contrast)).

| Vordergrund       | Hintergrund           | Kontrast     | Bewertung                           |
| ----------------- | --------------------- | ------------ | ----------------------------------- |
| `#111111` Schwarz | `#fbfaf3` Hintergrund | 18,05 : 1    | gut                                 |
| `#111111` Schwarz | `#ff7279` Koralle     | 7,14 : 1     | gut                                 |
| `#111111` Schwarz | `#fff38b` Gelb        | 16,59 : 1    | gut                                 |
| `#111111` Schwarz | `#70ffe0` Mint        | 15,35 : 1    | gut                                 |
| `#111111` Schwarz | `#db79ff` Violett     | 7,37 : 1     | gut                                 |
| `#ff7279` Koralle | `#111111` Schwarz     | 7,14 : 1     | gut                                 |
| `#ff7279` Koralle | `#ffffff` Weiß        | **2,65 : 1** | zu schwach für Text und Fokusrahmen |
| `#ff7279` Koralle | `#fbfaf3` Hintergrund | **2,53 : 1** | zu schwach für Text und Fokusrahmen |

Daraus folgt für die App: **Akzentfarben nur als Fläche mit schwarzer Schrift oder als Schrift auf Schwarz.**

### Abweichungen und abgeleitete Farben in der App

Diese Werte stehen nicht auf der Website. Sie sind aus den CI-Farben abgeleitet, weil die App mehr Zustände braucht.

| Farbe           | Wert                                       | Wofür                         | Grund                                                                  |
| --------------- | ------------------------------------------ | ----------------------------- | ---------------------------------------------------------------------- |
| Koralle dunkel  | `#c0303a`                                  | Fehlertexte auf hellem Grund  | Koralle als Schrift auf Weiß hat nur 2,65 : 1, der dunkle Ton 5,64 : 1 |
| Grau            | `#555555`                                  | Nebentexte                    | 7,13 : 1 auf dem Hintergrund                                           |
| getönte Flächen | `#ffe3e4`, `#fffbdc`, `#dcfff7`, `#f6deff` | Hinweisboxen mit Farbstreifen | Volle Akzentfarbe auf großen Flächen wirkt in der App zu laut          |
| Fokusrahmen     | Schwarz, auf Dunkel Gelb                   | Tastaturbedienung             | Die Website nutzt Koralle, das erreicht auf Hell keine 3 : 1           |

### Dunkelmodus

Die Website hat keinen Dunkelmodus, die App folgt der Systemeinstellung. Dann gilt: Hintergrund `#111111`,
Karten `#1f1d21` (Schwarz des Logos), Schrift Weiß, Hauptbuttons weiß mit schwarzer Schrift. Das entspricht den
dunklen Abschnitten der Website. Akzentfarben bleiben gleich. Alle Text-Kontraste liegen über 6 : 1.

## 3. Schrift

Auf der Website:

| Einsatz                                        | Schrift        | Hersteller                | Eingebunden            |
| ---------------------------------------------- | -------------- | ------------------------- | ---------------------- |
| Überschriften (Großbuchstaben, Laufweite 1 px) | „Fat Kat“      | HansCo Studio             | selbst gehostet, TTF   |
| Fließtext                                      | „Panforte Pro“ | Studio Kmzero / Zetafonts | selbst gehostet, WOFF2 |

Die App nutzt die Systemschrift und setzt Überschriften wie die Website in Großbuchstaben.

### Lizenzen für App und Repo (Stand 21.12.2026)

- **Keine der beiden Schriften kommt ins Repo.** Die Lizenzbedingungen von HansCo Studio untersagen, die Schriftdateien
  weiterzugeben oder zum Download bereitzustellen. Das gilt auch mit gekaufter Lizenz. Für „Panforte Pro“ ist ein Recht
  zur Weitergabe nicht belegt: Den Lizenztext der Pro-Fassung habe ich nicht gefunden, die Seite des Herstellers ließ
  sich nicht automatisch abrufen.
- **„Fat Kat“ in der App:** Laut Hersteller enthalten alle Kauflizenzen selbst gehostete Webschriften (Standard 149 $,
  Business 360 $, Corporate 999 $, Preise vom 21.12.2026). Den Einsatz in Apps und Software erlaubt nur die
  Corporate-Lizenz. Ob eine selbst gehostete Web-App als Website oder als App zählt, kann nur der Hersteller beantworten.
  Lizenznehmer müsste der Verein sein: Ein Auftragnehmer darf selbst gekaufte Schriftdateien laut Hersteller nicht an
  den Kunden weitergeben.
- **„Panforte Pro“ in der App:** Preis und Bedingungen sind nicht belegt. Beim Hersteller anfragen.
- **Alternative:** Schriften unter der SIL Open Font License 1.1, selbst gehostet. Die Lizenz erlaubt Einbetten und
  Weitergeben, Copyright-Hinweis und Lizenztext müssen beiliegen. Nach eigener Einschätzung kommen der Anmutung nahe:
  „Fraunces“ oder „Shrikhand“ für Überschriften, „Patrick Hand“ für handschriftlich wirkenden Text.
  Vor der Aufnahme prüfen: Die Lizenzdateien mancher Schriften enthalten Namen und E-Mail-Adressen der Gestalter,
  das berührt die Projektregel zu personenbezogenen Daten.
- **Nicht von fremden Servern laden:** Das LG München I hat am 20.01.2022 (Az. 3 O 17493/20) entschieden, dass das
  dynamische Laden von Google Fonts ohne Einwilligung die IP-Adresse unzulässig weitergibt. Schriften liegen deshalb
  immer auf dem eigenen Server.

Welche Schrift die App bekommt, entscheidet der Verein (Abschnitt 6).

## 4. Gestaltungsmerkmale der Website

- Überschriften in Großbuchstaben, sehr kräftig.
- Buttons als Pillen (`border-radius: 9999px`), schwarz mit korallen- oder weißer Schrift.
- Abschnitte als volle Farbflächen in Koralle, Gelb, Violett oder Schwarz.
- Fokusrahmen der Buttons in Koralle.

In der App übernommen: Großbuchstaben in Überschriften und Kopfzeile, Pillen-Buttons, schwarze Kopf- und
Navigationsleiste, volle Akzentflächen für Abzeichen und Hinweisbanner.

## 5. Notch, Dynamic Island und Android-Aussparungen

Vorgabe vom 11.12.2026: Die App berücksichtigt Aussparungen und Systemleisten.

### Umsetzung

| Baustein                                                    | Wo                              | Wirkung                                                                                     |
| ----------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------- |
| `viewport-fit=cover`                                        | `apps/web/index.html`           | Die Seite reicht bis an die Bildschirmränder, die App rückt den Inhalt selbst ein           |
| `env(safe-area-inset-*)` als `--safe-top` bis `--safe-left` | `apps/web/src/styles.css`       | Kopfzeile, Navigationsleiste, Inhalt und schwebende Elemente halten Abstand zu Aussparungen |
| `max(Abstand, Inset)` für die Seitenränder                  | `apps/web/src/styles.css`       | Im Querformat rückt der Inhalt neben der Aussparung ein, sonst gilt der normale Rand        |
| `min-height: 100dvh`                                        | `apps/web/src/styles.css`       | Die Höhe folgt der sichtbaren Fläche                                                        |
| Schwarze Kopfzeile bis unter die Statusleiste               | `apps/web/src/styles.css`       | Die weiße Schrift der Statusleiste bleibt in beiden Farbmodi lesbar                         |
| `apple-mobile-web-app-status-bar-style: black-translucent`  | `apps/web/index.html`           | Auf dem iPhone liegt der Inhalt unter der Statusleiste                                      |
| `theme-color` und `theme_color` `#111111`                   | `apps/web/index.html`, Manifest | Android färbt die Statusleiste der installierten App schwarz                                |

Geprüft mit Playwright in `apps/web/e2e/safe-area.spec.ts`: Der Test setzt in Chromium künstliche Abstände für vier
Fälle (Notch, Dynamic Island, Querformat, Android-Kameraloch) und prüft, dass kein Bedienelement darin liegt.
Die Zahlen sind Beispielwerte. Echte Geräte ersetzt das nicht.

### Was die Quellen sagen

- **iPhone:** `env(safe-area-inset-*)` und `viewport-fit=cover` gibt es seit iOS 11 (WebKit-Blog 7929). Apple empfiehlt
  dort das Muster `max(Abstand, env(...))`. Bei einer Drehung ändern sich die Werte.
- **Statusleiste auf dem iPhone:** Mit `black-translucent` nutzt der Inhalt den ganzen Bildschirm, die Schrift der
  Statusleiste ist weiß (archivierte Apple-Referenz, WebKit-Bug 210597). Im WebKit-Bugtracker gilt der Wert als
  veraltet (Bug 317153). Eine offizielle Dokumentation dazu gibt es nicht.
- **Der Stil wird beim Hinzufügen zum Home-Bildschirm festgeschrieben.** Wer das Tag später ändert, erreicht bereits
  installierte Web-Apps nicht (WebKit-Bugs 316008 und 260508, beide ohne Stellungnahme von Apple). Die Entscheidung
  muss also vor dem ersten Einsatz bei den Helfern stehen.
- **Bekannter Fehler:** In Web-Apps auf dem Home-Bildschirm lieferte `env(safe-area-inset-top)` in einzelnen Versionen
  von iOS 26 und 27 den Wert 0 (WebKit-Bug 301994, Stand 09.12.2026 wieder geöffnet). Dann läge die Kopfzeile unter
  der Statusleiste.
- **Android, installierte App:** Chrome zeichnet eine Web-App mit `display: standalone` nicht unter Statusleiste und
  Aussparung. Der Code dafür ist vorhanden, aber standardmäßig abgeschaltet (Chromium `main` vom 11.12.2026). Die
  Insets sind dort 0, die App braucht heute keine Sonderbehandlung. Schaltet Chrome das Verhalten frei, gilt es nur
  für Seiten mit `viewport-fit=cover`. Dann greifen dieselben Abstände wie auf dem iPhone.
- **Android, Browser-Tab:** Seit Chrome 135 (schrittweise freigeschaltet) reicht eine Seite mit `viewport-fit=cover`
  unten bis unter die Gestenleiste. Chrome empfiehlt für
  fest stehende Leisten die Kombination aus `safe-area-inset-bottom` und `safe-area-max-inset-bottom`. Die App nutzt
  bisher nur `safe-area-inset-bottom`.

## 6. Offen

- Freigabe des Vereins für Logo und Farben in der App und im öffentlichen Repo.
- Entscheidung des Vereins zur Schrift: Lizenzen für „Fat Kat“ und „Panforte Pro“ oder frei lizenzierte Schriften
  (Abschnitt 3).
- Test auf echten Geräten: Icon auf dem Home-Bildschirm (hell, dunkel, getönt), Statusleiste und Abstände auf einem
  iPhone mit Notch und einem mit Dynamic Island, installierte App auf Android.
- `black-translucent` behalten oder entfernen. Das hängt vom Gerätetest ab und muss vor der ersten Installation bei
  den Helfern entschieden sein (Abschnitt 5).
- Navigationsleiste im Android-Browser-Tab nach der Empfehlung von Chrome umstellen (Abschnitt 5).

## 7. Quellen

Gelesen am 11., 16. und 21.12.2026.

- Icons: https://w3c.github.io/manifest/, https://web.dev/articles/maskable-icon, https://web.dev/articles/add-manifest,
  https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/, https://firt.dev/notes/pwa-ios/,
  https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariWebContent/ConfiguringWebApplications/ConfiguringWebApplications.html,
  https://developer.apple.com/forums/thread/761615, https://bugs.webkit.org/show_bug.cgi?id=255596,
  https://developer.android.com/develop/ui/views/launch/icon_design_adaptive
- Schriften: https://hanscostudio.com/product/fat-kat/, https://hanscostudio.com/license/, https://hanscostudio.com/eula/,
  https://www.fontspace.com/panforte-font-f24701, https://github.com/google/fonts (Lizenztexte unter `ofl/`),
  https://www.gesetze-bayern.de/Content/Document/Y-300-Z-BECKRS-B-2022-N-612
- Aussparungen: https://webkit.org/blog/7929/designing-websites-for-iphone-x/,
  https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariHTMLRef/Articles/MetaTags.html,
  https://bugs.webkit.org/show_bug.cgi?id=210597, https://bugs.webkit.org/show_bug.cgi?id=317153,
  https://bugs.webkit.org/show_bug.cgi?id=316008, https://bugs.webkit.org/show_bug.cgi?id=260508,
  https://bugs.webkit.org/show_bug.cgi?id=301994, https://developer.chrome.com/docs/css-ui/edge-to-edge.md.txt,
  https://raw.githubusercontent.com/chromium/chromium/main/components/webapps/docs/android_architecture.md
