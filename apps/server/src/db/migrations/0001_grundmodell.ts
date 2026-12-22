import { type Kysely, sql } from 'kysely'

/**
 * Grundmodell der ersten Ausbaustufe: Festivaljahre, Konten, Bereiche, Schichten, Einteilungen, Verfügbarkeiten,
 * Push-Abos, News und Inhalte für Besucher. Der Einteilungs-Algorithmus und der Chat folgen in eigenen Migrationen.
 * Die LH-Nummern verweisen auf docs/lastenheft.md.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    -- Festivaljahr (LH-F-95). Genau ein Jahr ist aktiv.
    create table festival (
      id serial primary key,
      year integer not null unique,
      name text not null,
      starts_on date not null,
      ends_on date not null check (ends_on >= starts_on),
      signup_opens_at timestamptz,
      is_active boolean not null default false,
      map_image_path text,
      created_at timestamptz not null default now()
    );
    create unique index festival_one_active on festival (is_active) where is_active;

    -- Konto für Helfer, Bereichsleitungen und Orga (LH-F-01, LH-NF-06). Besucher brauchen kein Konto.
    create table app_user (
      id uuid primary key default gen_random_uuid(),
      email text not null check (email = lower(email)),
      password_hash text not null,
      display_name text not null,
      phone text not null,
      tshirt_size text not null,
      birth_year integer not null,
      experience text,
      is_orga boolean not null default false,
      -- Zufälliges Token im persönlichen QR-Code (LH-F-30). Neu erzeugbar, falls es in falsche Hände gerät.
      qr_token text not null unique,
      privacy_accepted_at timestamptz not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create unique index app_user_email on app_user (email);

    -- Sitzung. Gespeichert wird nur der SHA-256-Hash des Tokens aus dem Cookie.
    create table user_session (
      token_hash text primary key,
      user_id uuid not null references app_user on delete cascade,
      created_at timestamptz not null default now(),
      expires_at timestamptz not null,
      last_seen_at timestamptz not null default now(),
      user_agent text
    );
    create index user_session_user on user_session (user_id);

    create table password_reset (
      token_hash text primary key,
      user_id uuid not null references app_user on delete cascade,
      expires_at timestamptz not null,
      used_at timestamptz,
      created_at timestamptz not null default now()
    );

    -- Bereich, z. B. Hauptbar oder Küche (LH-F-90, LH-F-62).
    create table area (
      id serial primary key,
      festival_id integer not null references festival on delete cascade,
      name text not null,
      description text,
      meeting_point text,
      contact_info text,
      min_age integer check (min_age between 0 and 99),
      sort_order integer not null default 0,
      unique (festival_id, name)
    );

    -- Bereichsleitung: eine oder mehrere Personen je Bereich.
    create table area_lead (
      area_id integer not null references area on delete cascade,
      user_id uuid not null references app_user on delete cascade,
      primary key (area_id, user_id)
    );
    create index area_lead_user on area_lead (user_id);

    -- Wunschbereiche eines Helfers (LH-F-01, LH-F-22).
    create table area_preference (
      user_id uuid not null references app_user on delete cascade,
      area_id integer not null references area on delete cascade,
      primary key (user_id, area_id)
    );

    -- Schicht (LH-F-10). capacity = Plätze, required_count = Soll laut Personalschlüssel (LH-F-27), null = capacity.
    create table shift (
      id serial primary key,
      area_id integer not null references area on delete cascade,
      title text,
      kind text not null default 'regular' check (kind in ('regular', 'setup', 'teardown')),
      starts_at timestamptz not null,
      ends_at timestamptz not null,
      capacity integer not null check (capacity >= 0),
      required_count integer check (required_count >= 0),
      min_age integer check (min_age between 0 and 99),
      requires_approval boolean not null default false,
      notes text,
      created_at timestamptz not null default now(),
      check (ends_at > starts_at),
      -- Höchstens 2 Stunden je Schicht (LH-F-17), wie MAX_SHIFT_MINUTES in packages/shared.
      constraint shift_max_duration check (ends_at - starts_at <= interval '120 minutes')
    );
    create index shift_area_start on shift (area_id, starts_at);
    create index shift_start on shift (starts_at);

    -- Einteilung eines Helfers in eine Schicht (LH-F-11 bis LH-F-14, LH-F-30, LH-F-40).
    create table shift_assignment (
      id uuid primary key default gen_random_uuid(),
      shift_id integer not null references shift on delete cascade,
      user_id uuid not null references app_user on delete cascade,
      status text not null check (status in ('pending_approval', 'confirmed', 'cancelled')),
      source text not null check (source in ('self', 'proposal', 'emergency', 'orga')),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      decided_by uuid references app_user on delete set null,
      decided_at timestamptz,
      cancelled_at timestamptz,
      cancelled_by uuid references app_user on delete set null,
      checked_in_at timestamptz,
      checked_in_by uuid references app_user on delete set null,
      checked_out_at timestamptz,
      checked_out_by uuid references app_user on delete set null
    );
    -- Pro Schicht höchstens eine aktive Einteilung je Person.
    create unique index shift_assignment_active on shift_assignment (shift_id, user_id) where status <> 'cancelled';
    create index shift_assignment_user on shift_assignment (user_id);
    create index shift_assignment_shift on shift_assignment (shift_id);

    -- Verarbeitete Scans, damit offline gesammelte Scans beim Nachsenden nicht doppelt zählen (LH-NF-02).
    create table scan_event (
      client_id uuid primary key,
      assignment_id uuid references shift_assignment on delete cascade,
      type text not null check (type in ('check_in', 'check_out')),
      scanned_at timestamptz not null,
      scanned_by uuid references app_user on delete set null,
      received_at timestamptz not null default now(),
      result text not null
    );

    -- Verfügbarkeit (LH-F-02) und Verfügbarkeit für Auf- und Abbau (LH-F-16).
    create table availability (
      id serial primary key,
      user_id uuid not null references app_user on delete cascade,
      festival_id integer not null references festival on delete cascade,
      kind text not null check (kind in ('festival', 'setup', 'teardown')),
      starts_at timestamptz not null,
      ends_at timestamptz not null,
      check (ends_at > starts_at)
    );
    create index availability_user on availability (user_id, festival_id);

    -- Web-Push-Abo. user_id ist leer bei Besuchern ohne Konto (LH-F-73).
    create table push_subscription (
      id uuid primary key default gen_random_uuid(),
      user_id uuid references app_user on delete cascade,
      endpoint text not null unique,
      p256dh text not null,
      auth text not null,
      wants_visitor_news boolean not null default true,
      created_at timestamptz not null default now(),
      last_success_at timestamptz,
      failure_count integer not null default 0
    );
    create index push_subscription_user on push_subscription (user_id);

    -- News und Rundinfos (LH-F-60, LH-F-73).
    create table news (
      id serial primary key,
      festival_id integer not null references festival on delete cascade,
      title text not null,
      body text not null,
      audience text not null check (audience in ('all', 'helpers', 'visitors', 'area')),
      area_id integer references area on delete cascade,
      created_by uuid references app_user on delete set null,
      published_at timestamptz not null default now(),
      push_sent_at timestamptz,
      check (audience <> 'area' or area_id is not null)
    );
    create index news_festival on news (festival_id, published_at desc);

    -- Infoseiten für Besucher (Anreise, Parken, Shuttle, Camping, FAQ; LH-F-72) und Helfer (LH-F-62).
    create table info_page (
      id serial primary key,
      festival_id integer not null references festival on delete cascade,
      audience text not null check (audience in ('visitors', 'helpers')),
      slug text not null,
      title text not null,
      body text not null,
      sort_order integer not null default 0,
      updated_at timestamptz not null default now(),
      unique (festival_id, audience, slug)
    );

    -- Lineup und Timetable (LH-F-70).
    create table stage (
      id serial primary key,
      festival_id integer not null references festival on delete cascade,
      name text not null,
      sort_order integer not null default 0
    );
    create table performance (
      id serial primary key,
      festival_id integer not null references festival on delete cascade,
      stage_id integer not null references stage on delete cascade,
      artist_name text not null,
      description text,
      starts_at timestamptz not null,
      ends_at timestamptz not null,
      check (ends_at > starts_at)
    );
    create index performance_festival on performance (festival_id, starts_at);

    -- Bars mit Öffnungszeiten (LH-F-75) und Getränkekarte (LH-F-74).
    create table bar (
      id serial primary key,
      festival_id integer not null references festival on delete cascade,
      name text not null,
      description text,
      location_hint text,
      sort_order integer not null default 0
    );
    create table bar_opening (
      id serial primary key,
      bar_id integer not null references bar on delete cascade,
      starts_at timestamptz not null,
      ends_at timestamptz not null,
      check (ends_at > starts_at)
    );
    create table drink (
      id serial primary key,
      festival_id integer not null references festival on delete cascade,
      bar_id integer references bar on delete cascade,
      category text not null,
      name text not null,
      size text,
      price_cents integer not null check (price_cents >= 0),
      available boolean not null default true,
      sort_order integer not null default 0
    );
  `.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    drop table if exists drink, bar_opening, bar, performance, stage, info_page, news, push_subscription,
      availability, scan_event, shift_assignment, shift, area_preference, area_lead, area, password_reset,
      user_session, app_user, festival cascade;
  `.execute(db)
}
