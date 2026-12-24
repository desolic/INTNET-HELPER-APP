# Lastenheft: Helfer- und Festival-App Römersee Open Air

|               |                                                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Version       | 0.2 (Entwurf)                                                                                                                  |
| Stand         | 21.12.2026                                                                                                                     |
| Auftraggeber  | Römersee Kulturverein                                                                                                          |
| Auftragnehmer | _(Name eintragen)_                                                                                                             |
| Status        | Vom Auftragnehmer nach den Vorgaben des Auftraggebers zusammengestellt. **Der Verein muss den Entwurf prüfen und bestätigen.** |

Das Lastenheft beschreibt, **was** die App leisten soll und **wofür**. Nach DIN 69901-5 ist es die vom Auftraggeber festgelegte
Gesamtheit der Forderungen. **Wie** die Anforderungen umgesetzt werden, regelt das [Pflichtenheft](pflichtenheft.md).

## 1. Einleitung

### 1.1 Prioritäten

| Priorität | Bedeutung                                                                                  |
| --------- | ------------------------------------------------------------------------------------------ |
| **Muss**  | Zwingend für die erste Version (Sommer 2027). Ohne diese Anforderung keine Abnahme.        |
| **Soll**  | Für die erste Version gewünscht. Darf nur nach Absprache entfallen oder verschoben werden. |
| **Kann**  | Optional, z. B. wenn die nötigen Daten verfügbar sind, oder für eine spätere Version.      |

### 1.2 Begriffe

| Begriff              | Bedeutung                                                                                          |
| -------------------- | -------------------------------------------------------------------------------------------------- |
| Helfer               | Ehrenamtliche Person, die Schichten übernimmt                                                      |
| Bereich              | Einsatzbereich, z. B. Hauptbar, Bar Elefant, Küche, Infostand, Ordner, Parkplatz, Stagehands       |
| Bereichsleitung      | Verantwortliche Person eines Bereichs                                                              |
| Zentrale Orga        | Helferkoordination des Vereins, verwaltet die App                                                  |
| Schicht              | Zeitraum in einem Bereich mit einer bestimmten Zahl an Plätzen                                     |
| Personalschlüssel    | Benötigte Zahl an Helfern je Bereich und Zeitraum. Die Werte liefert der Auftraggeber.             |
| Check-in             | Bestätigung, dass ein Helfer zu Schichtbeginn vor Ort ist                                          |
| Einteilungsvorschlag | Vom System berechneter Vorschlag, wer welche Schicht übernehmen soll                               |
| Notfall-Einteilung   | Einteilung ohne Zustimmung des Helfers, wenn während des Festivals niemand einen Vorschlag annimmt |

## 2. Ausgangssituation

Quellen: roemersee.de mit den dort veröffentlichten Presseberichten der Heilbronner Stimme von 2024 und helferliste.online,
gelesen am 03.12.2026. Details in [`recherche-ist-zustand.md`](recherche-ist-zustand.md).

- Das Römersee Open Air ist ein kostenloses Festival des ehrenamtlichen Römersee Kulturvereins
  an der Villa Rustica bei Bad Rappenau-Zimmerhof. Das Festival gibt es „seit 1981“, den Verein laut roemersee.de seit 2000.
  Die 37. Ausgabe war für den 14. und 15. August 2026 angesetzt (Küchen- und Abbauschichten laut Helferliste
  bis 16. August).
- Die Helfer tragen sich auf helferliste.online in Schichten ein. 2026 gab es 8 Bereiche, 51 Schichten und 195 Plätze,
  davon 123 belegt (72 offen). Für den Aufbau gab es keine festen Schichten (12 Eintragungen). Laut Helferliste sollten
  die Zeiten erst kurz vorher per E-Mail oder WhatsApp mitgeteilt werden.
- Laut Auftraggeber sind es 100 bis 200 verschiedene Helfer (öffentlich nicht prüfbar; die Heilbronner Stimme
  nannte 2024 „rund 80 Helfer“).
- Helfer bekommen Gutscheine für Essen und Trinken sowie ein Helfer-Shirt.
- Wie weit helferliste.online einzelne Anforderungen dieses Dokuments schon abdeckt, wurde nicht geprüft.
  helferliste.online wirbt mit Erinnerungs-E-Mails. Ob der Verein sie nutzt, ist offen.

## 3. Zielsetzung

1. **Oberstes Ziel:** Die nächsten Schichten sind laufend ausreichend und korrekt besetzt, nach dem Personalschlüssel.
2. Eine App für Helfer, Bereichsleitungen, zentrale Orga und Besucher.
3. Erster Einsatz beim Festival im **Sommer 2027**, danach mehrjährige Nutzung für weitere Festivals.
   Ob das nächste Festival 2027 oder erst 2028 stattfindet, ist noch nicht geklärt (offener Punkt 12).

## 4. Nutzergruppen

| Gruppe          | Umfang                                                                                                                 | Aufgaben in der App                                                                        |
| --------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Helfer          | 100–200 Personen (laut Auftraggeber)                                                                                   | Registrieren, Schichten wählen, Vorschläge annehmen, einchecken, Infos lesen, chatten      |
| Bereichsleitung | eine oder mehrere je Bereich                                                                                           | Bereich überwachen, Freigaben erteilen, Vorschläge bestätigen, Fehlende melden, einchecken |
| Zentrale Orga   | wenige Personen                                                                                                        | Alles einrichten und pflegen, eskalierte Vorschläge bestätigen, Auf- und Abbau planen      |
| Besucher        | laut Verein rund 2.000 je Festival (roemersee.de/ueber-uns/); 2024 laut Heilbronner Stimme etwa 1.500 pro Tag erwartet | Programm, Lageplan, Getränkekarte, Infos und News                                          |

## 5. Funktionale Anforderungen

### 5.1 Registrierung und Profil

| ID      | Anforderung                                                                                                                            | Priorität |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| LH-F-01 | Helfer registrieren sich mit Name, E-Mail, Telefonnummer, T-Shirt-Größe, Geburtsjahr bzw. Mindestalter, Wunschbereichen und Erfahrung. | Muss      |
| LH-F-02 | Helfer geben ihre Verfügbarkeit an (Tage und Zeitfenster).                                                                             | Muss      |
| LH-F-03 | Helfer können ihre Daten ändern und ihr Konto löschen.                                                                                 | Muss      |

### 5.2 Schichten

| ID      | Anforderung                                                                                                                                                                                        | Priorität |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| LH-F-10 | Helfer sehen den Schichtplan nach Bereich und Tag, mit freien Plätzen.                                                                                                                             | Muss      |
| LH-F-11 | Helfer tragen sich selbst in frei wählbare Schichten ein.                                                                                                                                          | Muss      |
| LH-F-12 | Helfer tragen sich selbst wieder aus, auch kurzfristig (z. B. bei Krankheit).                                                                                                                      | Muss      |
| LH-F-13 | Helfer sehen ihre eigenen Schichten auf einen Blick.                                                                                                                                               | Muss      |
| LH-F-14 | Bestimmte Schichten sind nur nach Freigabe durch die Bereichsleitung möglich.                                                                                                                      | Muss      |
| LH-F-15 | Ein Mindestalter je Schicht oder Bereich wird berücksichtigt (z. B. beim Alkoholausschank).                                                                                                        | Muss      |
| LH-F-16 | Auf- und Abbau: Helfer melden ihre Verfügbarkeit (Tage und Zeiten). Die Orga plant kurzfristig und informiert die Helfer per Push.                                                                 | Muss      |
| LH-F-17 | Eine Schicht dauert **höchstens 2 Stunden**. Längere Einsätze werden auf mehrere Schichten verteilt. Vorgabe vom 11.12.2026. 2026 dauerten die Schichten noch 2,5 bis 4 Stunden (siehe Recherche). | Muss      |

### 5.3 Einteilungs-Algorithmus

| ID      | Anforderung                                                                                                                              | Priorität |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| LH-F-20 | Das System berechnet automatisch Einteilungsvorschläge, **vor und während des Festivals alle 30 Minuten**.                               | Muss      |
| LH-F-21 | Vorrang hat die ausreichende und laufend korrekte Besetzung der **nächsten Schichten** nach dem Personalschlüssel.                       | Muss      |
| LH-F-22 | Außerdem berücksichtigt es: Wünsche und Erfahrung, Verfügbarkeit, Fairness und Ruhezeiten, Mindestalter und Freigaben.                   | Muss      |
| LH-F-23 | Es darf auch vorschlagen, Helfer aus selbst gewählten Schichten in andere Schichten oder Bereiche zu verschieben.                        | Muss      |
| LH-F-24 | Ein Vorschlag geht zuerst an die zuständige Bereichsleitung. Reagiert sie nicht innerhalb von _X_ Minuten, geht er an die zentrale Orga. | Muss      |
| LH-F-25 | Nach der Bestätigung bekommt der Helfer eine Push-Nachricht und nimmt an oder lehnt ab. Lehnt er ab, folgt der nächste Vorschlag.        | Muss      |
| LH-F-26 | **Notfall-Einteilung:** Nimmt während des Festivals niemand an, wird ein Helfer direkt eingeteilt und informiert.                        | Muss      |
| LH-F-27 | Der Personalschlüssel je Bereich und Zeitraum ist in der App pflegbar.                                                                   | Muss      |

### 5.4 Check-in, Anwesenheit und Warnungen

| ID      | Anforderung                                                                                                                                                                                                                         | Priorität |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| LH-F-30 | Helfer werden zu Schichtbeginn per QR-Code eingecheckt.                                                                                                                                                                             | Muss      |
| LH-F-31 | Wer _X_ Minuten nach Schichtbeginn nicht eingecheckt ist, gilt als fehlend. Das fließt in die Einteilung ein.                                                                                                                       | Muss      |
| LH-F-32 | Die Bereichsleitung kann in der App melden, dass jemand fehlt oder mehr Helfer gebraucht werden.                                                                                                                                    | Muss      |
| LH-F-33 | Bereichsleitung und Orga bekommen eine **Meldung, wenn der Personalschlüssel nicht erreicht wird**, jetzt oder in den nächsten Schichten. Dazu kommen **Vorschläge, welche Personen von anderen Stellen verschoben werden können**. | Muss      |

### 5.5 Nachweis und Gutscheine

| ID      | Anforderung                                                                                                                                         | Priorität |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| LH-F-40 | Am Schichtende wird der QR-Code des Helfers gescannt. Damit gilt die Schicht als geleistet.                                                         | Soll      |
| LH-F-41 | Die Zahl der Gutscheine für Essen und Trinken richtet sich nach den **geleisteten Stunden**. Dazu kommt das Helfer-Shirt. Die Regeln sind pflegbar. | Soll      |

### 5.6 Benachrichtigungen

| ID      | Anforderung                                                                                                                                                                                                                                                                                          | Priorität |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| LH-F-50 | Push an Helfer: Die Anmeldung öffnet, Erinnerung vor der eigenen Schicht, kurzfristige Änderungen, Einteilungsvorschläge, Notfall-Einteilung.                                                                                                                                                        | Muss      |
| LH-F-51 | Push an Bereichsleitung und Orga: zu bestätigende Vorschläge, fehlende Helfer, Meldungen nach LH-F-33.                                                                                                                                                                                               | Muss      |
| LH-F-52 | Schicht-Infos nach LH-F-50 gehen zusätzlich per E-Mail raus, wenn die Push-Nachricht nicht zugestellt werden kann (z. B. kein Push-Abo auf dem Gerät oder Zustellung fehlgeschlagen). Helfer können im Profil wählen, dass sie Schicht-Infos immer auch per E-Mail bekommen. Vorgabe vom 11.12.2026. | Muss      |

### 5.7 Kommunikation und Infos für Helfer

| ID      | Anforderung                                                                                | Priorität                     |
| ------- | ------------------------------------------------------------------------------------------ | ----------------------------- |
| LH-F-60 | Die Orga verschickt News und Rundinfos an alle Helfer oder an einzelne Bereiche, mit Push. | Muss                          |
| LH-F-61 | Chat in der App, je Bereich bzw. je Schicht.                                               | Muss _(Priorität bestätigen)_ |
| LH-F-62 | Infos für Helfer: Ansprechpartner je Bereich, Treffpunkte, Zeiten, FAQ.                    | Muss                          |

### 5.8 Besucher

| ID      | Anforderung                                                             | Priorität |
| ------- | ----------------------------------------------------------------------- | --------- |
| LH-F-70 | Lineup und Timetable (Künstler, Bühnen, Spielzeiten).                   | Muss      |
| LH-F-71 | Lageplan des Geländes.                                                  | Muss      |
| LH-F-72 | Anreise, Parken, Shuttle, Camping und FAQ.                              | Muss      |
| LH-F-73 | News und Push für Besucher, z. B. bei Programmänderungen oder Unwetter. | Muss      |
| LH-F-74 | Getränkekarte der Bars.                                                 | Muss      |
| LH-F-75 | Öffnungszeiten der Bars.                                                | Muss      |
| LH-F-76 | Auslastung der Bars, wenn dafür Daten verfügbar sind.                   | Kann      |

### 5.9 Bereichsleitung

| ID      | Anforderung                                                                                                                                   | Priorität |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| LH-F-80 | Übersicht über den eigenen Bereich: Besetzung jetzt und in den nächsten Schichten, wer eingecheckt ist, Kontaktdaten der eingeteilten Helfer. | Muss      |
| LH-F-81 | Freigaben erteilen (LH-F-14), Vorschläge bestätigen (LH-F-24), Fehlende melden (LH-F-32), Meldungen empfangen (LH-F-33).                      | Muss      |
| LH-F-82 | Check-in und Schichtende-Scan durchführen (LH-F-30, LH-F-40).                                                                                 | Muss      |

### 5.10 Zentrale Orga

| ID      | Anforderung                                                                                | Priorität |
| ------- | ------------------------------------------------------------------------------------------ | --------- |
| LH-F-90 | Bereiche, Schichten, Plätze und Personalschlüssel anlegen und ändern.                      | Muss      |
| LH-F-91 | Helfer verwalten und Rollen vergeben (z. B. Bereichsleitung).                              | Muss      |
| LH-F-92 | Inhalte pflegen: Helfer-Infos, News, Lineup, Lageplan, Getränkekarte, Öffnungszeiten, FAQ. | Muss      |
| LH-F-93 | Eskalierte Einteilungsvorschläge bestätigen (LH-F-24).                                     | Muss      |
| LH-F-94 | Auf- und Abbau anhand der gemeldeten Verfügbarkeiten planen (LH-F-16).                     | Muss      |
| LH-F-95 | Ein neues Festivaljahr anlegen und die App so in den Folgejahren weiter nutzen.            | Muss      |

## 6. Nicht-funktionale Anforderungen

| ID       | Anforderung                                                                                                                                                                                                     | Priorität                         |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| LH-NF-01 | Auf aktuellen iPhones und Android-Geräten gut bedienbar. Der Zugang soll einfach sein. Ob Web-App oder Store-App, gibt der Auftraggeber nicht vor.                                                              | Muss                              |
| LH-NF-02 | **Offline:** Handyempfang ist vorhanden, trotzdem soll so viel wie möglich offline funktionieren. Vorschlag für den Mindestumfang: eigene Schichten, QR-Code, Helfer-Infos, Lageplan, Timetable, Getränkekarte. | Muss _(Mindestumfang bestätigen)_ |
| LH-NF-03 | Last: 100–200 Helfer, viele davon gleichzeitig beim Start der Anmeldung. Dazu Besucher in der Größenordnung von einigen Tausend (offener Punkt 18).                                                             | Muss                              |
| LH-NF-04 | Datenschutz nach DSGVO: nur nötige Daten, Einwilligung, Löschkonzept. Telefonnummern sehen nur Berechtigte (Bereichsleitung, Orga).                                                                             | Muss                              |
| LH-NF-05 | **Hosting beim Verein oder beim Auftragnehmer** (eigene Infrastruktur).                                                                                                                                         | Muss                              |
| LH-NF-06 | Rollen und Rechte: Helfer, Bereichsleitung, zentrale Orga, Besucher.                                                                                                                                            | Muss                              |
| LH-NF-07 | Oberfläche auf Deutsch. Die Texte werden so angelegt, dass weitere Sprachen, zuerst Englisch, später ohne Umbau dazukommen können.                                                                              | Muss                              |
| LH-NF-08 | Betrieb und Wartung durch den Auftragnehmer, mehrjährig.                                                                                                                                                        | Muss                              |
| LH-NF-09 | Hohe Verfügbarkeit während des Festivals. Die Zielwerte sind noch festzulegen.                                                                                                                                  | Muss                              |

## 7. Rahmenbedingungen

- **Termin:** einsatzbereit zum Festival im Sommer 2027. Die Helfer-Anmeldung startet einige Wochen vorher.
  Genaues Festivaldatum und Anmeldestart sind noch offen. Ein Termin nach 2026 ist nicht veröffentlicht.
  Laut miz.org findet das Festival alle 2 Jahre statt, dann wäre das nächste 2028 (offener Punkt 12, dringend).
- **Hosting:** siehe LH-NF-05.
- **Recht:** DSGVO, Jugendschutz, Impressum und Datenschutzerklärung. § 9 JuSchG regelt die Abgabe alkoholischer Getränke
  an Minderjährige, aber kein Mindestalter für Helfer am Ausschank. Ob das Jugendarbeitsschutzgesetz für ehrenamtliche
  Helfer gilt, ist unklar (§ 1 Abs. 2 JArbSchG) und mit der zuständigen Behörde zu klären. Die Mindestalter je Bereich
  legt der Verein fest (LH-F-15, offener Punkt 17). Keine Rechtsberatung.
- **Budget:** offen.

## 8. Abnahmekriterien (Vorschlag)

1. Alle Muss-Anforderungen sind auf je einem echten iPhone und Android-Gerät vorgeführt.
2. Der Offline-Umfang nach LH-NF-02 ist im Flugmodus geprüft.
3. Der Einteilungs-Algorithmus ist mit dem Personalschlüssel und Testdaten in Größe 2026 (51 Schichten, 195 Plätze) durchgespielt,
   einschließlich Ablehnung, Eskalation und Notfall-Einteilung. Die Testdaten teilen die Einsätze in Schichten von höchstens
   2 Stunden auf (LH-F-17). Dadurch sind es mehr Schichten als 2026.
4. Ein Probelauf mit echten Helfern vor dem Festival.

## 9. Offene Punkte

| Nr. | Frage                                                                                                                                                                                                                                                                                                                                                                                                                                            | Wer                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| 1   | Personalschlüssel je Bereich und Zeitraum. Als Ausgangspunkt können die Plätze der Helferliste 2026 dienen (Abschnitt 2), umgerechnet auf Schichten von höchstens 2 Stunden (LH-F-17).                                                                                                                                                                                                                                                           | Auftraggeber (wird nachgereicht) |
| 2   | Zeitwerte _X_: Toleranz beim Check-in, Frist bis zur Eskalation an die zentrale Orga, Annahmefrist für Helfer                                                                                                                                                                                                                                                                                                                                    | Auftraggeber                     |
| 3   | Notfall-Einteilung: automatisch oder nach Bestätigung durch die Orga? Nach welchen Kriterien wird ausgewählt? Vorschlag: erst nach Bestätigung durch Orga oder Bereichsleitung. Dann beruht die Entscheidung nicht ausschließlich auf automatisierter Verarbeitung (Art. 22 DSGVO).                                                                                                                                                              | Auftraggeber                     |
| 4   | Ab wann läuft der Algorithmus vor dem Festival? Ab Anmeldestart?                                                                                                                                                                                                                                                                                                                                                                                 | Auftraggeber                     |
| 5   | Chat: Priorität (Muss oder Soll), je Bereich oder je Schicht, Moderation. Ob der Digital Services Act und das Fernmeldegeheimnis (§ 3 TDDDG) für den Chat gelten, ist vor dem Start rechtlich zu klären.                                                                                                                                                                                                                                         | Auftraggeber                     |
| 6   | Bar-Auslastung: Woher kommen die Daten, z. B. manuell durch die Bar oder automatisch? Gibt es ein Kassensystem mit Schnittstelle? Vorschlag: manuelle Meldung durch die Bar. Kameras oder WLAN-Tracking würden personenbezogene Daten erfassen.                                                                                                                                                                                                  | Auftraggeber und Auftragnehmer   |
| 7   | Müssen sich Besucher registrieren, oder ist der Besucherteil ohne Konto nutzbar? Vorschlag: ohne Konto. Push erreicht auf dem iPhone nur Besucher, die die Web-App zum Homescreen hinzufügen.                                                                                                                                                                                                                                                    | Auftraggeber                     |
| 8   | Gutscheine: **Geklärt am 03.12.2026:** nach geleisteten Stunden (LH-F-41). Noch offen: Wie viele Stunden ergeben einen Gutschein, getrennt nach Essen und Getränken? Zählen die geplanten Schichtstunden oder die tatsächlichen (Check-in bis Schichtende-Scan)? Wird die Ausgabe vermerkt, damit nichts doppelt ausgegeben wird? Tatsächliche Stunden setzen den Schichtende-Scan voraus (LH-F-40, bisher Soll).                                | Auftraggeber                     |
| 9   | Sprachen: **Geklärt am 03.12.2026:** Start auf Deutsch, Englisch später (LH-NF-07).                                                                                                                                                                                                                                                                                                                                                              | –                                |
| 10  | Bleiben Helferkonten über mehrere Jahre erhalten? Welche Löschfristen gelten? Laut dem Landesbeauftragten für den Datenschutz Baden-Württemberg muss der Verein festlegen, welche Daten bis zu welchem Ereignis oder für welche Dauer verarbeitet werden.                                                                                                                                                                                        | Auftraggeber (Datenschutz)       |
| 11  | Budget und Vergütung. Sachkosten für einen eigenen Server mit Backup-Speicher und Domain: etwa 151 bis 296 € pro Jahr (eigene Rechnung aus Anbieterpreisen vom 05.12.2026). Der größte Posten ist die Arbeitszeit.                                                                                                                                                                                                                               | Auftraggeber und Auftragnehmer   |
| 12  | Festivaldatum und Anmeldestart. **Dringend:** Ein Termin nach 2026 ist nicht veröffentlicht (roemersee.de, Stand 21.12.2026). Laut miz.org ist der Turnus „Alle 2 Jahre“, die letzten Ausgaben waren 2024 und 2026. Dann wäre das nächste Festival 2028, nicht 2027. Findet es 2027 statt?                                                                                                                                                       | Auftraggeber                     |
| 13  | Prüfung und Bestätigung dieses Lastenhefts (Version 0.2) durch den Verein, am besten zusammen mit den Antworten auf die offenen Punkte                                                                                                                                                                                                                                                                                                           | Auftraggeber                     |
| 14  | Gilt die Höchstdauer von 2 Stunden (LH-F-17) auch für Auf- und Abbau? Möglich: für alle Schichten, ohne Auf- und Abbau oder eine eigene Höchstdauer für Auf- und Abbau. Bis zur Klärung gilt sie für alle Schichten.                                                                                                                                                                                                                             | Auftraggeber                     |
| 15  | Wie lange vor Schichtbeginn kommt die Erinnerung (LH-F-50)? Vorschlag: 120 Minuten (Voreinstellung im App-Entwurf).                                                                                                                                                                                                                                                                                                                              | Auftraggeber                     |
| 16  | Wie lange werden versendete Benachrichtigungen gespeichert? Vorschlag: 90 Tage (Voreinstellung im App-Entwurf), abgestimmt mit der Datenschutzerklärung.                                                                                                                                                                                                                                                                                         | Auftraggeber (Datenschutz)       |
| 17  | Welche Mindestalter gelten je Bereich und Schicht (z. B. Ausschank, Kasse), und wie wird das Alter erfasst? Das Geburtsjahr (LH-F-01) reicht für die Grenzen 16 und 18 nicht. Vorschlag: Altersgruppe am ersten Festivaltag abfragen (unter 16, 16–17, ab 18), bei Minderjährigen das Einverständnis der Eltern erfassen. Ob das Jugendarbeitsschutzgesetz gilt, klärt der Verein mit der zuständigen Behörde (Abschnitt 7).                     | Auftraggeber                     |
| 18  | Soll die Lastannahme in LH-NF-03 (Besucher „in der Größenordnung von einigen Tausend“) an die belegten Zahlen angepasst werden? Laut Verein waren es rund 2.000 je Festival, 2024 wurden etwa 1.500 pro Tag erwartet. Vorschlag: bis 2.000 Besucher pro Tag, per Lasttest bestätigt.                                                                                                                                                             | Auftraggeber und Auftragnehmer   |
| 19  | Wie viele verschiedene Personen haben 2026 geholfen, und mit wie vielen rechnet der Verein beim nächsten Festival? Öffentlich sichtbar sind nur 135 Eintragungen (123 in Schichten, 12 beim Aufbau), eine Person kann sich mehrfach eingetragen haben.                                                                                                                                                                                           | Auftraggeber                     |
| 20  | Darf die Bereichsleitung je Platz eine Rangliste (z. B. die besten 3) einmal bestätigen, statt jeden Folgevorschlag einzeln (LH-F-24)? Das System fragt die Helfer dann nacheinander an, bei kurzem Vorlauf parallel. Vorschlag: ja, weil sich sonst Bestätigungs- und Annahmefristen addieren. LH-F-24 würde dafür angepasst.                                                                                                                   | Auftraggeber                     |
| 21  | Der Auftragnehmer hat am 10.12.2026 entschieden, die App als Web-App (PWA) für alle Rollen zu bauen. Auf dem iPhone gibt es Push nur, wenn die Web-App zum Homescreen hinzugefügt wurde. Akzeptiert der Verein das für Helfer und Bereichsleitungen? Vorschlag: Anleitung zum Hinzufügen in der App, Schicht-Infos zusätzlich per E-Mail (LH-F-52) und als Abnahmekriterium Push-Empfang und QR-Scan auf einem echten iPhone als Homescreen-App. | Auftraggeber                     |
| 22  | Wer hostet, der Verein oder der Auftragnehmer (LH-NF-05), und wie wird der Datenschutz organisiert? Verantwortlich ist der Verein. Hostet der Auftragnehmer, braucht es vor dem Start einen Vertrag zur Auftragsverarbeitung (Art. 28 DSGVO). Dazu kommen ein Verzeichnis der Verarbeitungstätigkeiten (Art. 30), Datenschutzinformationen (Art. 13) und die Prüfung, ob ein Datenschutzbeauftragter nötig ist (§ 38 BDSG).                      | Auftraggeber und Auftragnehmer   |
| 23  | Wer darf welche Telefonnummern sehen (LH-NF-04), und welche Nummer steht bei den Ansprechpartnern je Bereich (LH-F-62)? Vorschlag: Bereichsleitungen sehen nur die Nummern der Helfer, die in ihrem Bereich bestätigt eingeteilt sind, bis 4 Stunden nach der Schicht. Auf dem Gerät der Bereichsleitung bleiben sie höchstens 2 Tage gespeichert. Die Orga sieht alle, Helfer sehen keine Nummern anderer Helfer. Für Ansprechpartner eine Funktionsnummer oder die Einwilligung der Bereichsleitung.                                                                 | Auftraggeber (Datenschutz)       |
| 24  | Ist der Offline-Mindestumfang nach LH-NF-02 bestätigt? Sollen auch Eingaben offline möglich sein, z. B. Check-in-Scans und Austragen? Auf dem iPhone gibt es kein Background Sync: Offline erfasste Eingaben gehen erst raus, wenn die App wieder offen ist und Netz hat.                                                                                                                                                                        | Auftraggeber                     |
| 25  | Welche Verfügbarkeit gilt während des Festivals (LH-NF-09), und welche Bereitschaft leistet der Auftragnehmer? Vorschlag: Rufbereitschaft am Festivalwochenende, ein vorbereiteter Ersatzserver und nächtliche Backups, deren Wiederherstellung vor jedem Festival getestet wird.                                                                                                                                                                | Auftraggeber und Auftragnehmer   |
| 26  | Nach wie vielen Minuten ohne Empfangsbestätigung des Geräts geht eine Schicht-Info zusätzlich per E-Mail raus (LH-F-52)? Vorschlag: 10 Minuten (Voreinstellung im App-Entwurf). Bei kürzerem Vorlauf bis zum Schichtbeginn geht die E-Mail sofort mit raus.                                                                                                                                                                                      |                                  |
| 27  | Muss die E-Mail-Adresse bei der Registrierung bestätigt werden (Link in einer E-Mail)? Im App-Entwurf gehen Benachrichtigungen bisher an unbestätigte Adressen. Vorschlag: Bestätigung vor dem Start einführen, damit keine Mails an fremde Adressen gehen.                                                                                                                                                                                      |                                  |
| 28  | Soll das Profil die Geräte zeigen, auf denen jemand angemeldet ist und Push bekommt, mit der Möglichkeit, einzelne abzumelden? Vorschlag: ja. Im App-Entwurf gibt es das noch nicht.                                                                                                                                                                                                                                                             |                                  |
| 29  | Wer testet Push vor dem Festival auf echten Geräten (iPhone als Web-App auf dem Homescreen, Android)? Bisher ist Push nur in der Emulation geprüft. Vorschlag: Testlauf mit einigen Helfern und ihren eigenen Geräten, bevor die Anmeldung startet.                                                                                                                                                                                              |                                  |

## Quellen

- https://www.roemersee.de/ (gelesen am 03.12.2026; Startseite und „Über uns“ am 21.12.2026 erneut geprüft, kein Termin nach 2026)
- https://roemersee.de/ueber-uns/ und https://roemersee.de/lineup/ (gelesen am 03.12.2026)
- Heilbronner Stimme vom 13.08.2024 und 19.08.2024, als Bild auf https://roemersee.de/bilder/ (gelesen am 03.12.2026):
  https://roemersee.de/wp-content/uploads/2024/08/HST_13.08.2024.jpg,
  https://roemersee.de/wp-content/uploads/2024/08/HST_19.08.2024.jpg
- https://helferliste.online/roemerseeopenair2026 und https://www.helferliste.online/ (gelesen am 03.12.2026)
- Musikinformationszentrum, Turnus „Alle 2 Jahre“, Stand 26.03.2026:
  https://miz.org/de/institutionen/roemersee-open-air-i37773 (gelesen am 03.12.2026)
- Vorgaben des Auftraggebers aus der Anforderungsaufnahme vom 03.12.2026
- Vorgaben vom 11.12.2026 (LH-F-17, LH-F-52)
- Voreinstellungen im App-Entwurf auf dem Branch `intnet/app-grundgeruest`, Stand 21.12.2026 (offene Punkte 15 und 16):
  `apps/server/src/config.ts` und `apps/server/src/modules/notify/service.ts`
- Begriffsabgrenzung Lastenheft und Pflichtenheft nach DIN 69901-5, laut Sekundärquellen (die Norm selbst ist kostenpflichtig):
  https://erp-software.org/lastenheft-vs-pflichtenheft/, https://www.lexware.de/wissen/unternehmerlexikon/lastenheft/
- Recht (abgerufen am 05.12.2026, keine Rechtsberatung):
  - Jugendschutz: https://www.gesetze-im-internet.de/juschg/__9.html, https://www.gesetze-im-internet.de/jarbschg/__1.html,
    https://www.komnet.nrw.de/_sitetools/dialog/5829
  - DSGVO (Art. 5, 13, 22, 28, 30): https://eur-lex.europa.eu/legal-content/DE/TXT/HTML/?uri=CELEX:32016R0679
  - § 38 BDSG: https://www.gesetze-im-internet.de/bdsg_2018/__38.html
  - Chat: https://www.gesetze-im-internet.de/ttdsg/__3.html, Digital Services Act:
    https://eur-lex.europa.eu/legal-content/DE/TXT/HTML/?uri=CELEX:32022R2065
  - Datenschutz im Verein:
    https://www.baden-wuerttemberg.datenschutz.de/wp-content/uploads/2020/06/OH-Datenschutz-im-Verein-nach-der-DSGVO.pdf,
    https://www.datenschutzzentrum.de/uploads/praxisreihe/PR1_Vereine_2024.pdf
  - Kameras und WLAN-Tracking (offener Punkt 6):
    https://www.edpb.europa.eu/sites/default/files/files/file1/edpb_guidelines_201903_video_devices_en_0.pdf,
    https://www.aepd.es/guides/wi-fi-tracking-technologies-guidance-for-data-controllers.pdf
- Technik (abgerufen am 05.12.2026):
  - Web Push auf iOS nur für Web-Apps auf dem Homescreen: https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/
  - Kein Background Sync in Safari: https://raw.githubusercontent.com/mdn/browser-compat-data/main/api/SyncManager.json
  - Preise für die Sachkosten (offener Punkt 11): https://www.netcup.com/de/server/vps, https://www.ionos.de/server/vps,
    https://www.hetzner.com/de/storage/storage-box/bx11?country=de, https://www.hetzner.com/de/domainregistration/
