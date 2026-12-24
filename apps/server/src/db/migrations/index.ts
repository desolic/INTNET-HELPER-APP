import type { Migration } from 'kysely/migration'
import * as m0001 from './0001_grundmodell.js'
import * as m0002 from './0002_benachrichtigungen.js'
import * as m0003 from './0003_web_push.js'
import * as m0004 from './0004_push_adressen.js'
import * as m0005 from './0005_eintraege.js'
import * as m0006 from './0006_freigabe_zurueck.js'

/** Alle Migrationen in fester Reihenfolge. Neue Migrationen hier eintragen. */
export const migrations: Record<string, Migration> = {
  '0001_grundmodell': m0001,
  '0002_benachrichtigungen': m0002,
  '0003_web_push': m0003,
  '0004_push_adressen': m0004,
  '0005_eintraege': m0005,
  '0006_freigabe_zurueck': m0006,
}
