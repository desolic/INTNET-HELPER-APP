/**
 * Liefert das Ziel als Pfad dieser App (mit Abfrage und Anker), sonst den Ersatzpfad.
 *
 * Geprüft wird mit dem URL-Parser und einem Vergleich der Origin, nicht am Text: Bei http und https liest der Parser
 * einen Backslash wie einen Schrägstrich und entfernt Tab und Zeilenumbruch. „/\host/x“ und „/<Tab>/host/x“ sind für
 * ihn deshalb fremde Adressen, obwohl sie mit einem einzelnen „/“ beginnen.
 */
export function safeInternalPath(target: string | null | undefined, origin: string, fallback = '/helfer'): string {
  if (!target) return fallback
  let url: URL
  try {
    url = new URL(target, origin)
  } catch {
    return fallback
  }
  if (url.origin !== origin) return fallback
  return url.pathname + url.search + url.hash
}
