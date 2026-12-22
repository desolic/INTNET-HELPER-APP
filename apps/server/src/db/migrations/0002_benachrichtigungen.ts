import { type Kysely, sql } from 'kysely'

/**
 * Benachrichtigungen an Konten (LH-F-50 bis LH-F-52): Einstellung für E-Mail und ein Ausgangskorb.
 * Jede Benachrichtigung geht zuerst per Push raus. Per E-Mail kommt sie, wenn Push bei der Person nicht ankommt
 * oder wenn sie das im Profil so eingestellt hat. Der Ausgangskorb übersteht Neustarts und Ausfälle des Mailservers.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    -- 'fallback' = E-Mail nur, wenn Push nicht ankommt; 'always' = immer zusätzlich per E-Mail (LH-F-52).
    alter table app_user
      add column notify_email text not null default 'fallback' check (notify_email in ('fallback', 'always'));

    create table notification (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references app_user on delete cascade,
      kind text not null check (kind in (
        'shift_reminder', 'assignment_added', 'assignment_approved', 'assignment_rejected', 'assignment_cancelled', 'test'
      )),
      -- Angaben zur Schicht zum Zeitpunkt des Ereignisses, damit die Nachricht auch nach dem Löschen der Schicht stimmt.
      data jsonb not null default '{}',
      -- Verhindert doppelte Benachrichtigungen, z. B. eine zweite Erinnerung für dieselbe Schicht.
      dedupe_key text unique,
      created_at timestamptz not null default now(),
      -- Danach nicht mehr zustellen, z. B. eine Erinnerung nach Schichtbeginn.
      expires_at timestamptz,
      next_attempt_at timestamptz not null default now(),
      attempts integer not null default 0,
      push_result text check (push_result in ('sent', 'no_subscription', 'failed', 'skipped')),
      email_result text check (email_result in ('sent', 'not_needed', 'failed', 'skipped')),
      last_error text,
      done_at timestamptz
    );
    create index notification_due on notification (next_attempt_at) where done_at is null;
    create index notification_user on notification (user_id, created_at desc);
    create index notification_done on notification (done_at) where done_at is not null;
  `.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    drop table if exists notification;
    alter table app_user drop column if exists notify_email;
  `.execute(db)
}
