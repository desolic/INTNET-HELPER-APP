import { type Kysely, sql } from 'kysely'

/**
 * Push-Abos, die ein Push-Dienst als erloschen gemeldet hat (LH-F-50).
 *
 * Ein Browser kann ein erloschenes Abo weiter ausgeben. Die App trüge es dann bei jedem Start wieder ein und zeigte Push
 * als eingeschaltet. Mit dieser Liste lehnt der Server es ab, und die App meldet es im Browser ab
 * (modules/push/service.ts). Gespeichert ist nur ein Hash über Adresse und Schlüssel des Abos ohne Bezug zum Konto.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table push_endpoint_gone (
      subscription_hash text primary key,
      gone_at timestamptz not null default now()
    );
  `.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists push_endpoint_gone`.execute(db)
}
