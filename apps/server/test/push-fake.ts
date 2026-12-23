import { randomBytes } from 'node:crypto'
import type { Database } from '../src/db/index.js'
import type { PushRequest, PushTarget, PushTransport, TransportResult } from '../src/lib/push.js'

/** Push-Attrappe: merkt sich alle Sendungen. Das Ergebnis lässt sich je Test und je Gerät einstellen. */
export interface FakePush {
  transport: PushTransport
  calls: { target: PushTarget; request: PushRequest }[]
  /** Ergebnis für alle Geräte oder je Endpoint. Eine Funktion wird beim Senden aufgerufen. */
  respond: (r: Responder) => void
  reset: () => void
}

type Result = TransportResult | Error
type Responder = Result | ((target: PushTarget, request: PushRequest) => Result | Promise<Result>)

export const ACCEPTED: TransportResult = { kind: 'accepted', status: 201, ttl: null }

export function createFakePush(): FakePush {
  const calls: FakePush['calls'] = []
  let responder: Responder = ACCEPTED
  return {
    calls,
    respond: (r) => {
      responder = r
    },
    reset: () => {
      calls.length = 0
      responder = ACCEPTED
    },
    transport: async (target, request) => {
      calls.push({ target, request })
      const result = typeof responder === 'function' ? await responder(target, request) : responder
      if (result instanceof Error) throw result
      return result
    },
  }
}

/** Ein Gerät mit Push-Abo für die Person. */
export async function addDevice(
  db: Database,
  userId: string,
  values: Partial<{
    endpoint: string
    consecutive_unacked: number
    last_success_at: string
    installation_id: string
  }> = {},
) {
  return db
    .insertInto('push_subscription')
    .values({
      user_id: userId,
      endpoint: values.endpoint ?? `https://fcm.googleapis.com/fcm/send/${randomBytes(12).toString('hex')}`,
      // Form wie im Browser: 65 Bytes mit 0x04 am Anfang (unkomprimierter Punkt auf P-256) und 16 Bytes.
      p256dh: Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
      consecutive_unacked: values.consecutive_unacked ?? 0,
      last_success_at: values.last_success_at ?? null,
      installation_id: values.installation_id ?? null,
    })
    .returningAll()
    .executeTakeFirstOrThrow()
}

/** Das Bestätigungs-Token aus der Nutzlast einer Sendung, wie es der Service Worker liest. */
export function ackIdOf(call: { request: PushRequest } | undefined): string {
  if (!call) throw new Error('Keine Push-Sendung')
  const payload = JSON.parse(call.request.payload) as { notification: { data: { ack: string } } }
  return payload.notification.data.ack
}
