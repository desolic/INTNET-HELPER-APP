# Pflichtenheft: Helfer- und Festival-App Römersee Open Air

| | |
|---|---|
| Version | 0.1 (Gerüst) |
| Stand | 03.12.2026 |
| Auftragnehmer | *(Name eintragen)* |
| Auftraggeber | Römersee Kulturverein |
| Bezug | [Lastenheft](lastenheft.md) Version 0.1 |
| Status | **Gerüst.** Die technische Entscheidung (Abschnitt 3) ist offen. Die Abschnitte ab 4 werden danach ausgefüllt. |

Das Pflichtenheft beschreibt, **wie** und **womit** der Auftragnehmer die Anforderungen des Lastenhefts umsetzt.
Nach DIN 69901-5 enthält es die vom Auftragnehmer erarbeiteten Realisierungsvorgaben.

## 1. Zielbestimmung

Umsetzung aller Muss-Anforderungen des Lastenhefts bis zum Festival im Sommer 2027.
Soll-Anforderungen nach Möglichkeit, Kann-Anforderungen nach Absprache.

## 2. Einsatzumgebung

- Helfer, Bereichsleitungen und Besucher nutzen eigene Smartphones (iOS und Android), die Orga zusätzlich Desktop-Browser.
- Betrieb auf eigener Infrastruktur des Vereins oder des Auftragnehmers (LH-NF-05).
- Auf dem Gelände gibt es Handyempfang, er ist aber nicht garantiert (LH-NF-02).

## 3. Bewertung der Lösungswege

Grundlage: Prüfungen vom 02. und 03.12.2026, siehe [`engelsystem-test/README.md`](engelsystem-test/README.md) und [`recherche-ist-zustand.md`](recherche-ist-zustand.md).
Nur Geprüftes ist als Fakt eingetragen. Ungeprüftes ist als solches markiert.

| Anforderung | helferliste.online (Ist) | Engelsystem v3.7.1 | Fertige Event-/Crew-Apps (SaaS) | Eigenentwicklung |
|---|---|---|---|---|
| Selbst eintragen und austragen (LH-F-11, -12) | ja (laut Listentext, nicht getestet) | ja (getestet) | je nach Anbieter | umsetzbar |
| Freigabe besonderer Schichten (LH-F-14) | nicht geprüft | Engeltypen mit Einschränkung („restricted“) vorhanden, Ablauf nicht getestet | je nach Anbieter | umsetzbar |
| Automatische Einteilung alle 30 Min. mit Bestätigung (LH-F-20 bis -26) | nicht geprüft | im Code nicht gefunden | nicht geprüft | umsetzbar, größter Aufwand |
| Push (LH-F-50, -51) | nicht geprüft | nein, nur E-Mail | je nach Anbieter | umsetzbar (Abschnitt 4) |
| Chat je Bereich (LH-F-61) | nicht geprüft | nein, nur Nachrichten zwischen zwei Nutzern | je nach Anbieter | umsetzbar |
| Besucherteil (LH-F-70 bis -76) | nein | auf engelsystem.de nicht genannt | je nach Anbieter | umsetzbar |
| Offline (LH-NF-02) | nicht geprüft | nein, kein Service Worker | je nach Anbieter | umsetzbar |
| Hosting beim Verein oder Auftragnehmer (LH-NF-05) | nein (Dienst) | ja (Open Source, GPL-2.0) | nein (läuft beim Anbieter) | ja |

**Folgerung, noch nicht beschlossen:** Nur eine Eigenentwicklung erfüllt alle Muss-Anforderungen zusammen mit dem Self-Hosting.
Zu prüfen ist, ob einzelne Teile auf vorhandener Open-Source-Software aufbauen können, statt alles neu zu bauen.

**Entscheidung:** *offen (Auftragnehmer)*

## 4. Systemarchitektur

*Offen.* Zu entscheiden:
- **Web-App (PWA) oder Store-App:**
  - Auf iOS gibt es Web Push nur für Web-Apps auf dem Homescreen (ab iOS 16.4).
  - Store-Apps müssen die App-Store-Richtlinie 4.2 erfüllen.
  - Details in `CLAUDE.md`, Abschnitt „Geprüfte Fakten“.
- **Offline-Strategie:** lokaler Speicher, Abgleich nach Verbindungsabbruch, Check-in-Scans offline zwischenspeichern.
- **QR-Scan im Browser bzw. in der App:** Kamerazugriff auf iOS und Android noch prüfen.
- **Backend, Datenbank und Push-Dienst** passend zum Self-Hosting.

## 5. Umsetzung der Anforderungen

*Offen.* Tabelle LH-ID → Umsetzung → Abnahmetest, sobald Abschnitt 4 entschieden ist.

## 6. Einteilungs-Algorithmus

*Offen. Hängt am Personalschlüssel (Lastenheft, offener Punkt 1).* Zu klären:
- Ziel und Nebenbedingungen formal festlegen: Vorrang hat die Besetzung der nächsten Schichten (LH-F-21), danach die Kriterien aus LH-F-22.
- Takt alle 30 Minuten (LH-F-20). Wie verhält er sich bei kurzfristigen Änderungen zwischen zwei Läufen?
- Ablauf: Vorschlag, Bestätigung, Eskalation, Annahme oder Ablehnung, Notfall-Einteilung (LH-F-24 bis -26).
- Nachvollziehbarkeit: Warum wurde wer vorgeschlagen?

## 7. Datenmodell

*Offen.*

## 8. Datenschutz und Sicherheit

*Offen.* Mindestens:
- Verzeichnis der Verarbeitungstätigkeiten
- Rechtsgrundlagen und Einwilligungen
- Löschkonzept (Lastenheft, offener Punkt 10)
- Rollen und Rechte (LH-NF-06)
- Schutz der Telefonnummern (LH-NF-04)

## 9. Betrieb und Wartung

Der Auftragnehmer betreibt und wartet die App mehrjährig (LH-NF-08).
Details wie Updates, Backups, Monitoring während des Festivals und Erreichbarkeit sind offen.

## 10. Test und Abnahme

Grundlage sind die Abnahmekriterien in Lastenheft Abschnitt 8. Der Testplan ist offen.

## 11. Zeitplan bis Sommer 2027

*Offen.* Abhängig von Festivaldatum und Anmeldestart (Lastenheft, offener Punkt 12).
