import { type Kysely, sql } from 'kysely'

/**
 * Web Push für Konten (LH-F-50, LH-F-52).
 *
 * Ein „201 angenommen“ des Push-Dienstes heißt nur, dass der Dienst die Nachricht angenommen hat, nicht dass sie
 * angezeigt wurde (RFC 8030, Abschnitt 5). Deshalb bestätigt der Service Worker jede Nachricht, die ihn erreicht
 * (Einzelheiten in modules/push/service.ts). Bleibt die Bestätigung aus, geht die Nachricht per E-Mail raus.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table push_subscription
      -- Zufällige Kennung der App-Installation auf dem Gerät. Damit lassen sich ersetzte Abos desselben Geräts löschen.
      add column installation_id uuid,
      -- Wie oft hintereinander eine angenommene Nachricht nicht bestätigt wurde.
      add column consecutive_unacked integer not null default 0,
      add column last_ack_at timestamptz,
      -- Letzte Statusmeldung der App von diesem Gerät.
      add column last_seen_at timestamptz,
      add column last_error text,
      -- Erste Ablehnung des Push-Dienstes seit dem letzten Erfolg. Ab hier zählt failure_count die Ablehnungen.
      add column first_rejected_at timestamptz;
    create index push_subscription_installation on push_subscription (installation_id);

    -- Eine Zustellung je Benachrichtigung und Gerät. Die id ist zugleich das Bestätigungs-Token in der Push-Nachricht.
    create table push_delivery (
      id uuid primary key default gen_random_uuid(),
      notification_id uuid not null references notification on delete cascade,
      subscription_id uuid references push_subscription on delete set null,
      -- pending = wird gesendet, accepted = Dienst hat angenommen, acked = Gerät hat bestätigt,
      -- missed = keine Bestätigung bis zur Frist, gone = Abo existiert nicht mehr, failed = Dienst hat abgelehnt
      status text not null default 'pending'
        check (status in ('pending', 'accepted', 'acked', 'missed', 'gone', 'failed')),
      http_status integer,
      created_at timestamptz not null default now(),
      acked_at timestamptz
    );
    create index push_delivery_notification on push_delivery (notification_id);
    -- Angenommene, noch nicht bestätigte Zustellungen, für die Prüfung nach Ablauf der Frist.
    create index push_delivery_open on push_delivery (notification_id) where status = 'accepted';

    alter table notification
      -- Bis wann das Gerät den Empfang bestätigen muss, sonst E-Mail.
      add column ack_deadline_at timestamptz,
      add column push_acked_at timestamptz,
      -- Warum die Benachrichtigung (auch) per E-Mail kam (LH-F-52).
      add column email_reason text check (email_reason in (
        'always', 'urgent', 'short_notice', 'push_not_accepted', 'push_unreliable', 'no_ack'
      ));
  `.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table notification
      drop column if exists ack_deadline_at,
      drop column if exists push_acked_at,
      drop column if exists email_reason;
    drop table if exists push_delivery;
    drop index if exists push_subscription_installation;
    alter table push_subscription
      drop column if exists installation_id,
      drop column if exists consecutive_unacked,
      drop column if exists last_ack_at,
      drop column if exists last_seen_at,
      drop column if exists last_error,
      drop column if exists first_rejected_at;
  `.execute(db)
}
