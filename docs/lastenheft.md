# Lastenheft: Helfer- und Festival-App Römersee Open Air

| | |
|---|---|
| Version | 0.1 (Entwurf) |
| Stand | 04.12.2026 |
| Auftraggeber | Römersee Kulturverein |
| Auftragnehmer | *(Name eintragen)* |
| Status | Vom Auftragnehmer nach den Vorgaben des Auftraggebers zusammengestellt. **Der Verein muss den Entwurf prüfen und bestätigen.** |

Das Lastenheft beschreibt, **was** die App leisten soll und **wofür**. Nach DIN 69901-5 ist es die vom Auftraggeber festgelegte
Gesamtheit der Forderungen. **Wie** die Anforderungen umgesetzt werden, regelt das [Pflichtenheft](pflichtenheft.md).

## 1. Einleitung

### 1.1 Prioritäten

| Priorität | Bedeutung |
|---|---|
| **Muss** | Zwingend für die erste Version (Sommer 2027). Ohne diese Anforderung keine Abnahme. |
| **Soll** | Für die erste Version gewünscht. Darf nur nach Absprache entfallen oder verschoben werden. |
| **Kann** | Optional, z. B. wenn die nötigen Daten verfügbar sind, oder für eine spätere Version. |

### 1.2 Begriffe

| Begriff | Bedeutung |
|---|---|
| Helfer | Ehrenamtliche Person, die Schichten übernimmt |
| Bereich | Einsatzbereich, z. B. Hauptbar, Bar Elefant, Küche, Infostand, Ordner, Parkplatz, Stagehands |
| Bereichsleitung | Verantwortliche Person eines Bereichs |
| Zentrale Orga | Helferkoordination des Vereins, verwaltet die App |
| Schicht | Zeitraum in einem Bereich mit einer bestimmten Zahl an Plätzen |
| Personalschlüssel | Benötigte Zahl an Helfern je Bereich und Zeitraum. Die Werte liefert der Auftraggeber. |
| Check-in | Bestätigung, dass ein Helfer zu Schichtbeginn vor Ort ist |
| Einteilungsvorschlag | Vom System berechneter Vorschlag, wer welche Schicht übernehmen soll |
| Notfall-Einteilung | Einteilung ohne Zustimmung des Helfers, wenn während des Festivals niemand einen Vorschlag annimmt |

## 2. Ausgangssituation

Quellen: roemersee.de und helferliste.online, gelesen am 03.12.2026. Details in [`recherche-ist-zustand.md`](recherche-ist-zustand.md).

- Das Römersee Open Air ist ein kostenloses Festival des ehrenamtlichen Römersee Kulturvereins, „seit 1981“,
  an der Villa Rustica bei Bad Rappenau-Zimmerhof. 2026 fand die 37. Ausgabe vom 14. bis 16. August statt.
- Die Helfer tragen sich auf helferliste.online in Schichten ein. 2026 gab es 8 Bereiche, 51 Schichten und 207 Plätze,
  davon 135 belegt. Für den Aufbau gab es keine festen Schichten, die Zeiten kamen kurzfristig per E-Mail oder WhatsApp.
- Laut Auftraggeber sind es 100 bis 200 verschiedene Helfer.
- Helfer bekommen Gutscheine für Essen und Trinken sowie ein Helfer-Shirt.
- Wie weit helferliste.online einzelne Anforderungen dieses Dokuments schon abdeckt (z. B. E-Mail-Erinnerungen), wurde nicht geprüft.

## 3. Zielsetzung

1. **Oberstes Ziel:** Die nächsten Schichten sind laufend ausreichend und korrekt besetzt, nach dem Personalschlüssel.
2. Eine App für Helfer, Bereichsleitungen, zentrale Orga und Besucher.
3. Erster Einsatz beim Festival im **Sommer 2027**, danach mehrjährige Nutzung für weitere Festivals.

## 4. Nutzergruppen

| Gruppe | Umfang | Aufgaben in der App |
|---|---|---|
| Helfer | 100–200 Personen | Registrieren, Schichten wählen, Vorschläge annehmen, einchecken, Infos lesen, chatten |
| Bereichsleitung | eine oder mehrere je Bereich | Bereich überwachen, Freigaben erteilen, Vorschläge bestätigen, Fehlende melden, einchecken |
| Zentrale Orga | wenige Personen | Alles einrichten und pflegen, eskalierte Vorschläge bestätigen, Auf- und Abbau planen |
| Besucher | 2024 etwa 4.000 (nur über Suchergebnis, nicht geprüft) | Programm, Lageplan, Getränkekarte, Infos und News |

## 5. Funktionale Anforderungen

### 5.1 Registrierung und Profil

| ID | Anforderung | Priorität |
|---|---|---|
| LH-F-01 | Helfer registrieren sich mit Name, E-Mail, Telefonnummer, T-Shirt-Größe, Geburtsjahr bzw. Mindestalter, Wunschbereichen und Erfahrung. | Muss |
| LH-F-02 | Helfer geben ihre Verfügbarkeit an (Tage und Zeitfenster). | Muss |
| LH-F-03 | Helfer können ihre Daten ändern und ihr Konto löschen. | Muss |

### 5.2 Schichten

| ID | Anforderung | Priorität |
|---|---|---|
| LH-F-10 | Helfer sehen den Schichtplan nach Bereich und Tag, mit freien Plätzen. | Muss |
| LH-F-11 | Helfer tragen sich selbst in frei wählbare Schichten ein. | Muss |
| LH-F-12 | Helfer tragen sich selbst wieder aus, auch kurzfristig (z. B. bei Krankheit). | Muss |
| LH-F-13 | Helfer sehen ihre eigenen Schichten auf einen Blick. | Muss |
| LH-F-14 | Bestimmte Schichten sind nur nach Freigabe durch die Bereichsleitung möglich. | Muss |
| LH-F-15 | Ein Mindestalter je Schicht oder Bereich wird berücksichtigt (z. B. beim Alkoholausschank). | Muss |
| LH-F-16 | Auf- und Abbau: Helfer melden ihre Verfügbarkeit (Tage und Zeiten). Die Orga plant kurzfristig und informiert die Helfer per Push. | Muss |

### 5.3 Einteilungs-Algorithmus

| ID | Anforderung | Priorität |
|---|---|---|
| LH-F-20 | Das System berechnet automatisch Einteilungsvorschläge, **vor und während des Festivals alle 30 Minuten**. | Muss |
| LH-F-21 | Vorrang hat die ausreichende und laufend korrekte Besetzung der **nächsten Schichten** nach dem Personalschlüssel. | Muss |
| LH-F-22 | Außerdem berücksichtigt es: Wünsche und Erfahrung, Verfügbarkeit, Fairness und Ruhezeiten, Mindestalter und Freigaben. | Muss |
| LH-F-23 | Es darf auch vorschlagen, Helfer aus selbst gewählten Schichten in andere Schichten oder Bereiche zu verschieben. | Muss |
| LH-F-24 | Ein Vorschlag geht zuerst an die zuständige Bereichsleitung. Reagiert sie nicht innerhalb von *X* Minuten, geht er an die zentrale Orga. | Muss |
| LH-F-25 | Nach der Bestätigung bekommt der Helfer eine Push-Nachricht und nimmt an oder lehnt ab. Lehnt er ab, folgt der nächste Vorschlag. | Muss |
| LH-F-26 | **Notfall-Einteilung:** Nimmt während des Festivals niemand an, wird ein Helfer direkt eingeteilt und informiert. | Muss |
| LH-F-27 | Der Personalschlüssel je Bereich und Zeitraum ist in der App pflegbar. | Muss |

### 5.4 Check-in, Anwesenheit und Warnungen

| ID | Anforderung | Priorität |
|---|---|---|
| LH-F-30 | Helfer werden zu Schichtbeginn per QR-Code eingecheckt. | Muss |
| LH-F-31 | Wer *X* Minuten nach Schichtbeginn nicht eingecheckt ist, gilt als fehlend. Das fließt in die Einteilung ein. | Muss |
| LH-F-32 | Die Bereichsleitung kann in der App melden, dass jemand fehlt oder mehr Helfer gebraucht werden. | Muss |
| LH-F-33 | Bereichsleitung und Orga bekommen eine **Meldung, wenn der Personalschlüssel nicht erreicht wird**, jetzt oder in den nächsten Schichten. Dazu kommen **Vorschläge, welche Personen von anderen Stellen verschoben werden können**. | Muss |

### 5.5 Nachweis und Gutscheine

| ID | Anforderung | Priorität |
|---|---|---|
| LH-F-40 | Am Schichtende wird der QR-Code des Helfers gescannt. Damit gilt die Schicht als geleistet. | Soll |
| LH-F-41 | Die Zahl der Gutscheine für Essen und Trinken richtet sich nach den **geleisteten Stunden**. Dazu kommt das Helfer-Shirt. Die Regeln sind pflegbar. | Soll |

### 5.6 Benachrichtigungen

| ID | Anforderung | Priorität |
|---|---|---|
| LH-F-50 | Push an Helfer: Die Anmeldung öffnet, Erinnerung vor der eigenen Schicht, kurzfristige Änderungen, Einteilungsvorschläge, Notfall-Einteilung. | Muss |
| LH-F-51 | Push an Bereichsleitung und Orga: zu bestätigende Vorschläge, fehlende Helfer, Meldungen nach LH-F-33. | Muss |

### 5.7 Kommunikation und Infos für Helfer

| ID | Anforderung | Priorität |
|---|---|---|
| LH-F-60 | Die Orga verschickt News und Rundinfos an alle Helfer oder an einzelne Bereiche, mit Push. | Muss |
| LH-F-61 | Chat in der App, je Bereich bzw. je Schicht. | Muss *(Priorität bestätigen)* |
| LH-F-62 | Infos für Helfer: Ansprechpartner je Bereich, Treffpunkte, Zeiten, FAQ. | Muss |

### 5.8 Besucher

| ID | Anforderung | Priorität |
|---|---|---|
| LH-F-70 | Lineup und Timetable (Künstler, Bühnen, Spielzeiten). | Muss |
| LH-F-71 | Lageplan des Geländes. | Muss |
| LH-F-72 | Anreise, Parken, Shuttle, Camping und FAQ. | Muss |
| LH-F-73 | News und Push für Besucher, z. B. bei Programmänderungen oder Unwetter. | Muss |
| LH-F-74 | Getränkekarte der Bars. | Muss |
| LH-F-75 | Öffnungszeiten der Bars. | Muss |
| LH-F-76 | Auslastung der Bars, wenn dafür Daten verfügbar sind. | Kann |

### 5.9 Bereichsleitung

| ID | Anforderung | Priorität |
|---|---|---|
| LH-F-80 | Übersicht über den eigenen Bereich: Besetzung jetzt und in den nächsten Schichten, wer eingecheckt ist, Kontaktdaten der eingeteilten Helfer. | Muss |
| LH-F-81 | Freigaben erteilen (LH-F-14), Vorschläge bestätigen (LH-F-24), Fehlende melden (LH-F-32), Meldungen empfangen (LH-F-33). | Muss |
| LH-F-82 | Check-in und Schichtende-Scan durchführen (LH-F-30, LH-F-40). | Muss |

### 5.10 Zentrale Orga

| ID | Anforderung | Priorität |
|---|---|---|
| LH-F-90 | Bereiche, Schichten, Plätze und Personalschlüssel anlegen und ändern. | Muss |
| LH-F-91 | Helfer verwalten und Rollen vergeben (z. B. Bereichsleitung). | Muss |
| LH-F-92 | Inhalte pflegen: Helfer-Infos, News, Lineup, Lageplan, Getränkekarte, Öffnungszeiten, FAQ. | Muss |
| LH-F-93 | Eskalierte Einteilungsvorschläge bestätigen (LH-F-24). | Muss |
| LH-F-94 | Auf- und Abbau anhand der gemeldeten Verfügbarkeiten planen (LH-F-16). | Muss |
| LH-F-95 | Ein neues Festivaljahr anlegen und die App so in den Folgejahren weiter nutzen. | Muss |

## 6. Nicht-funktionale Anforderungen

| ID | Anforderung | Priorität |
|---|---|---|
| LH-NF-01 | Auf aktuellen iPhones und Android-Geräten gut bedienbar. Der Zugang soll einfach sein. Ob Web-App oder Store-App, gibt der Auftraggeber nicht vor. | Muss |
| LH-NF-02 | **Offline:** Handyempfang ist vorhanden, trotzdem soll so viel wie möglich offline funktionieren. Vorschlag für den Mindestumfang: eigene Schichten, QR-Code, Helfer-Infos, Lageplan, Timetable, Getränkekarte. | Muss *(Mindestumfang bestätigen)* |
| LH-NF-03 | Last: 100–200 Helfer, viele davon gleichzeitig beim Start der Anmeldung. Dazu Besucher in der Größenordnung von einigen Tausend. | Muss |
| LH-NF-04 | Datenschutz nach DSGVO: nur nötige Daten, Einwilligung, Löschkonzept. Telefonnummern sehen nur Berechtigte (Bereichsleitung, Orga). | Muss |
| LH-NF-05 | **Hosting beim Verein oder beim Auftragnehmer** (eigene Infrastruktur). | Muss |
| LH-NF-06 | Rollen und Rechte: Helfer, Bereichsleitung, zentrale Orga, Besucher. | Muss |
| LH-NF-07 | Oberfläche auf Deutsch. Die Texte werden so angelegt, dass weitere Sprachen, zuerst Englisch, später ohne Umbau dazukommen können. | Muss |
| LH-NF-08 | Betrieb und Wartung durch den Auftragnehmer, mehrjährig. | Muss |
| LH-NF-09 | Hohe Verfügbarkeit während des Festivals. Die Zielwerte sind noch festzulegen. | Muss |

## 7. Rahmenbedingungen

- **Termin:** einsatzbereit zum Festival im Sommer 2027. Die Helfer-Anmeldung startet einige Wochen vorher.
  Genaues Festivaldatum und Anmeldestart sind noch offen.
- **Hosting:** siehe LH-NF-05.
- **Recht:** DSGVO, Jugendschutz (Mindestalter beim Ausschank), Impressum und Datenschutzerklärung.
- **Budget:** offen.

## 8. Abnahmekriterien (Vorschlag)

1. Alle Muss-Anforderungen sind auf je einem echten iPhone und Android-Gerät vorgeführt.
2. Der Offline-Umfang nach LH-NF-02 ist im Flugmodus geprüft.
3. Der Einteilungs-Algorithmus ist mit dem Personalschlüssel und Testdaten in Größe 2026 (51 Schichten, 207 Plätze) durchgespielt,
   einschließlich Ablehnung, Eskalation und Notfall-Einteilung.
4. Ein Probelauf mit echten Helfern vor dem Festival.

## 9. Offene Punkte

| Nr. | Frage | Wer |
|---|---|---|
| 1 | Personalschlüssel je Bereich und Zeitraum | Auftraggeber (wird nachgereicht) |
| 2 | Zeitwerte *X*: Toleranz beim Check-in, Frist bis zur Eskalation an die zentrale Orga, Annahmefrist für Helfer | Auftraggeber |
| 3 | Notfall-Einteilung: automatisch oder nach Bestätigung durch die Orga? Nach welchen Kriterien wird ausgewählt? | Auftraggeber |
| 4 | Ab wann läuft der Algorithmus vor dem Festival? Ab Anmeldestart? | Auftraggeber |
| 5 | Chat: Priorität (Muss oder Soll), je Bereich oder je Schicht, Moderation | Auftraggeber |
| 6 | Bar-Auslastung: Woher kommen die Daten, z. B. manuell durch die Bar oder automatisch? | Auftraggeber und Auftragnehmer |
| 7 | Müssen sich Besucher registrieren, oder ist der Besucherteil ohne Konto nutzbar? | Auftraggeber |
| 8 | Gutscheine: **Geklärt am 03.12.2026:** nach geleisteten Stunden (LH-F-41). Noch offen: Wie viele Stunden ergeben einen Gutschein, getrennt nach Essen und Getränken? Zählen die geplanten Schichtstunden oder die tatsächlichen (Check-in bis Schichtende-Scan)? Wird die Ausgabe vermerkt, damit nichts doppelt ausgegeben wird? | Auftraggeber |
| 9 | Sprachen: **Geklärt am 03.12.2026:** Start auf Deutsch, Englisch später (LH-NF-07). | – |
| 10 | Bleiben Helferkonten über mehrere Jahre erhalten? Welche Löschfristen gelten? | Auftraggeber (Datenschutz) |
| 11 | Budget und Vergütung | Auftraggeber und Auftragnehmer |
| 12 | Festivaldatum 2027 und Anmeldestart | Auftraggeber |
| 13 | Prüfung und Bestätigung dieses Lastenhefts durch den Verein | Auftraggeber |

## Quellen

- https://www.roemersee.de/ (gelesen am 03.12.2026)
- https://helferliste.online/roemerseeopenair2026 (gelesen am 03.12.2026)
- Vorgaben des Auftraggebers aus der Anforderungsaufnahme vom 03.12.2026
- Begriffsabgrenzung Lastenheft und Pflichtenheft nach DIN 69901-5, laut Sekundärquellen (die Norm selbst ist kostenpflichtig):
  https://erp-software.org/lastenheft-vs-pflichtenheft/, https://www.lexware.de/wissen/unternehmerlexikon/lastenheft/
