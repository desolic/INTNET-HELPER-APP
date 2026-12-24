import { type Kysely, sql } from 'kysely'

const kinds = (list: string[]) => sql`
  alter table notification
    drop constraint notification_kind_check,
    add constraint notification_kind_check check (kind in (${sql.join(list.map((kind) => sql.lit(kind)))}))
`

const before = [
  'shift_reminder',
  'assignment_added',
  'assignment_approved',
  'assignment_rejected',
  'assignment_cancelled',
  'test',
]

/** Nachricht, wenn die Bereichsleitung eine Freigabe zurücknimmt (LH-F-14, LH-F-50). */
export async function up(db: Kysely<unknown>): Promise<void> {
  await kinds([...before, 'assignment_reopened']).execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`delete from notification where kind = 'assignment_reopened'`.execute(db)
  await kinds(before).execute(db)
}
