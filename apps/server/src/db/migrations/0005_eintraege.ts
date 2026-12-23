import { type Kysely, sql } from 'kysely'

/**
 * scan_event hält auch Einträge von Hand fest und merkt sich die Zeiten davor (LH-F-30, LH-F-40).
 *
 * Ein Eintrag kann mehrere Schichten ändern: Der Check-in für die nächste beendet die vorige, ein Scan am Ende trägt den
 * ganzen Einsatz ein. Beim Zurücknehmen muss alles davon wieder wie vorher sein (modules/lead/entries.ts).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table scan_event
      -- Reihenfolge der Einträge. received_at reicht nicht, weil gleichzeitige Transaktionen aufeinander warten.
      add column seq bigint generated always as identity,
      -- Geänderte Einteilungen mit den Zeiten davor, null nach dem Zurücknehmen.
      add column before jsonb,
      -- Stand immer auf „ok“: Abgelehnte Scans werden nicht gespeichert.
      drop column result;
  `.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table scan_event
      drop column seq,
      drop column before,
      add column result text not null default 'ok';
  `.execute(db)
}
