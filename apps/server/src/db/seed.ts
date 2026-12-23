import '../env.js'
import { MAX_SHIFT_MINUTES } from '@roa/shared'
import { sql } from 'kysely'
import { loadConfig } from '../config.js'
import { hashPassword, randomToken } from '../lib/crypto.js'
import { createDb, type Database } from './index.js'
import { migrateToLatest } from './migrator.js'

/**
 * Testdaten für Entwicklung und Vorführung. Bereiche und Besetzung wie in der Helferliste 2026 (8 Bereiche, 51 Blöcke,
 * 195 Plätze, siehe docs/recherche-ist-zustand.md). Seit dem 11.12.2026 dauert eine Schicht höchstens 2 Stunden
 * (LH-F-17), deshalb wird jeder 4-Stunden-Block in zwei Schichten zu je 2 Stunden mit gleicher Platzzahl geteilt.
 * Uhrzeiten, Mindestalter und alle Personen sind erfunden.
 * Aufruf: pnpm db:seed -- --reset   (löscht vorher ALLE Daten)
 *         pnpm db:seed -- --reset --live   (Festival läuft gerade, zum Ausprobieren von Check-in und Übersicht)
 */

const AREAS: { name: string; capacities: number[]; minAge?: number; description: string; meetingPoint: string }[] = [
  {
    name: 'Hauptbar',
    capacities: [5, 5, 6, 6, 5, 5],
    minAge: 16,
    description: 'Ausschank an der Hauptbühne.',
    meetingPoint: 'Hinter der Hauptbar',
  },
  {
    name: 'Bar Elefant',
    capacities: [5, 6, 6, 6, 5, 5],
    minAge: 16,
    description: 'Ausschank an der Elefantenbühne.',
    meetingPoint: 'Bar Elefant, Seiteneingang',
  },
  {
    name: 'Küche',
    capacities: [6, 7, 7, 7, 7, 7, 7, 7, 7, 6, 6],
    description: 'Essen vorbereiten und ausgeben.',
    meetingPoint: 'Küchenzelt',
  },
  {
    name: 'Infostand',
    capacities: [2, 2, 2, 2, 2, 2],
    description: 'Fragen beantworten, Fundsachen annehmen.',
    meetingPoint: 'Infostand am Eingang',
  },
  {
    name: 'Ordner',
    capacities: [2, 2, 2, 2, 2],
    minAge: 18,
    description: 'Wege freihalten, ansprechbar sein.',
    meetingPoint: 'Infostand am Eingang',
  },
  {
    name: 'Parkplatz',
    capacities: [2, 2, 2, 2, 2],
    description: 'Autos einweisen.',
    meetingPoint: 'Einfahrt Parkplatz',
  },
  {
    name: 'Stagehands Hauptbühne',
    capacities: [2, 2, 2, 2, 2, 2],
    description: 'Umbau zwischen den Auftritten.',
    meetingPoint: 'Bühnenaufgang Hauptbühne',
  },
  {
    name: 'Stagehands Elefant',
    capacities: [2, 2, 2, 2, 2, 2],
    description: 'Umbau zwischen den Auftritten.',
    meetingPoint: 'Bühnenaufgang Elefant',
  },
]

/** Einfacher, reproduzierbarer Zufall, damit die Testdaten bei jedem Lauf gleich aussehen. */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

const HOUR = 3_600_000

/** Zeitpunkt am Festivaltag (0 = erster Tag) um die angegebene Stunde. `start` ist der erste Tag um 0 Uhr. */
const at = (start: number, day: number, hour: number) => new Date(start + (day * 24 + hour) * HOUR).toISOString()

/** Verteilt n Blöcke zu je 4 h ab Freitag 16 Uhr, Samstag und Sonntag ab 12 Uhr. */
function slotsFor(n: number, festivalStart: number): { start: string; end: string }[] {
  const plan: [number, number][] = []
  const days: [number, number, number][] = [
    [0, 16, 4],
    [1, 12, 4],
    [2, 12, 3],
  ]
  for (const [day, from, count] of days) for (let i = 0; i < count; i++) plan.push([day, from + i * 4])
  // Mehr Schichten als Blöcke (Küche): zusätzliche, versetzt beginnende Schichten.
  for (let i = 0; plan.length < n; i++) plan.push([1 + (i % 2), 14 + 4 * Math.floor(i / 2)])
  return plan
    .slice(0, n)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .map(([day, hour]) => ({ start: at(festivalStart, day, hour), end: at(festivalStart, day, hour + 4) }))
}

/**
 * Beginn des ersten Festivaltags: der 13. August im nächsten Jahr. Mit `live` so, dass jetzt der Freitagabend läuft: Eine
 * Schicht hat vor ein bis zwei Stunden begonnen, die nächste beginnt innerhalb einer Stunde. Die Uhrzeiten passen dann
 * nicht mehr zu einem Festival.
 */
function festivalStart(live: boolean): number {
  // Mitternacht nach MESZ (UTC+2)
  if (!live) return Date.UTC(new Date().getUTCFullYear() + 1, 7, 13, -2)
  return Math.floor(Date.now() / HOUR) * HOUR - 21 * HOUR
}

async function seed(db: Database, live: boolean) {
  const start = festivalStart(live)
  // Mittags, damit das Datum in jeder Zeitzone stimmt
  const day = (n: number) => at(start, n, 12).slice(0, 10)
  const year = Number(day(0).slice(0, 4))
  const shiftHours = MAX_SHIFT_MINUTES / 60
  const festival = await db
    .insertInto('festival')
    .values({
      year,
      name: `Römersee Open Air ${year} (Testdaten)`,
      starts_on: day(0),
      ends_on: day(2),
      signup_opens_at: null,
      is_active: true,
    })
    .returning('id')
    .executeTakeFirstOrThrow()

  const shiftIds: { id: number; areaIndex: number; capacity: number; start: string; end: string }[] = []
  for (const [i, a] of AREAS.entries()) {
    const area = await db
      .insertInto('area')
      .values({
        festival_id: festival.id,
        name: a.name,
        description: a.description,
        meeting_point: a.meetingPoint,
        contact_info: `Bereichsleitung ${a.name} (Testkonto)`,
        min_age: a.minAge ?? null,
        sort_order: i,
      })
      .returning('id')
      .executeTakeFirstOrThrow()
    const blocks = slotsFor(a.capacities.length, start)
    for (const [j, capacity] of a.capacities.entries()) {
      const block = blocks[j]
      if (!block) continue
      for (let from = Date.parse(block.start); from < Date.parse(block.end); from += shiftHours * HOUR) {
        const slot = {
          start: new Date(from).toISOString(),
          end: new Date(from + shiftHours * HOUR).toISOString(),
        }
        const first = j === 0 && slot.start === block.start
        const s = await db
          .insertInto('shift')
          .values({
            area_id: area.id,
            title: first ? 'Erste Schicht' : null,
            starts_at: slot.start,
            ends_at: slot.end,
            capacity,
            // Schichtleitung an der Bar nur mit Freigabe (Beispiel für LH-F-14).
            requires_approval: a.name === 'Hauptbar' && first,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
        shiftIds.push({ id: s.id, areaIndex: i, capacity, start: slot.start, end: slot.end })
      }
    }
  }

  const password = process.env.SEED_PASSWORD ?? 'testpasswort-123'
  const passwordHash = await hashPassword(password)
  const mkUser = async (email: string, name: string, birthYear: number, isOrga = false) =>
    (
      await db
        .insertInto('app_user')
        .values({
          email,
          password_hash: passwordHash,
          display_name: name,
          phone: '+49 000 0000000',
          tshirt_size: 'M',
          birth_year: birthYear,
          is_orga: isOrga,
          qr_token: randomToken(18),
          privacy_accepted_at: new Date().toISOString(),
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id

  await mkUser('orga@example.org', 'Orga (Testkonto)', 1980, true)
  const lead = await mkUser('bl-hauptbar@example.org', 'Bereichsleitung Hauptbar (Testkonto)', 1985)
  const firstArea = await db.selectFrom('area').select('id').where('name', '=', 'Hauptbar').executeTakeFirstOrThrow()
  await db.insertInto('area_lead').values({ area_id: firstArea.id, user_id: lead }).execute()

  // 120 Testhelfer, etwa 63 % der Plätze belegt wie 2026 (123 von 195 Plätzen).
  const rand = rng(2026)
  const helpers: string[] = []
  for (let i = 1; i <= 120; i++) {
    helpers.push(
      await mkUser(
        `helfer${String(i).padStart(3, '0')}@example.org`,
        `Testhelfer ${i}`,
        1970 + Math.floor(rand() * 38),
      ),
    )
  }
  const busy = new Map<string, { start: string; end: string }[]>()
  let placed = 0
  for (const s of shiftIds) {
    const target = Math.round(s.capacity * 0.63)
    for (let k = 0; k < target; k++) {
      for (let tries = 0; tries < 20; tries++) {
        const u = helpers[Math.floor(rand() * helpers.length)] as string
        const own = busy.get(u) ?? []
        if (own.some((o) => o.start < s.end && s.start < o.end)) continue
        const dup = await db
          .selectFrom('shift_assignment')
          .select('id')
          .where('shift_id', '=', s.id)
          .where('user_id', '=', u)
          .executeTakeFirst()
        if (dup) continue
        await db
          .insertInto('shift_assignment')
          .values({ shift_id: s.id, user_id: u, status: 'confirmed', source: 'self' })
          .execute()
        busy.set(u, [...own, s])
        placed++
        break
      }
    }
  }

  console.log(
    `Festival ${year}: ${AREAS.length} Bereiche, ${shiftIds.length} Schichten, ${shiftIds.reduce((n, s) => n + s.capacity, 0)} Plätze, ${placed} belegt.`,
  )
  console.log(`Testkonten (Passwort: ${password}): orga@example.org, bl-hauptbar@example.org, helfer001@example.org …`)
}

const config = loadConfig()
if (config.NODE_ENV === 'production') {
  console.error('Testdaten werden in Produktion nicht eingespielt.')
  process.exit(1)
}
const db = createDb(config.DATABASE_URL, 2)
await migrateToLatest(db as never)
const existing = await db.selectFrom('festival').select('id').executeTakeFirst()
if (existing && !process.argv.includes('--reset')) {
  console.error('Die Datenbank enthält schon Daten. Mit --reset werden ALLE Daten gelöscht und neu angelegt.')
  await db.destroy()
  process.exit(1)
}
if (process.argv.includes('--reset')) {
  const { rows } = await sql<{ tablename: string }>`
    select tablename from pg_tables where schemaname = 'public' and tablename not like 'kysely_%'
  `.execute(db)
  if (rows.length)
    await sql.raw(`truncate ${rows.map((r) => `"${r.tablename}"`).join(', ')} restart identity cascade`).execute(db)
}
await seed(db, process.argv.includes('--live'))
await db.destroy()
