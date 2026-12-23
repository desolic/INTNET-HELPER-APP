/**
 * Liefert das Ziel als Pfad dieser App (mit Abfrage und Anker), sonst den Ersatzpfad.
 *
 * Geprüft wird mit dem URL-Parser und einem Vergleich der Origin, nicht am Text: Bei http und https liest der Parser
 * einen Backslash wie einen Schrägstrich und entfernt Tab und Zeilenumbruch. „/\host/x“ und „/<Tab>/host/x“ sind für
 * ihn deshalb fremde Adressen, obwohl sie mit einem einzelnen „/“ beginnen.
 *
 * Punkt-Segmente entfernt der Parser ebenfalls: Aus „/.//host/x“ wird der Pfad „//host/x“. Die Origin stimmt dann,
 * als Adresse gelesen zeigt der Pfad aber wieder nach außen.
 */
export function safeInternalPath(target: string | null | undefined, origin: string, fallback = '/helfer'): string {
  if (!target) return fallback
  let url: URL
  try {
    url = new URL(target, origin)
  } catch {
    return fallback
  }
  if (url.origin !== origin || url.pathname.startsWith('//')) return fallback
  return url.pathname + url.search + url.hash
}
