import { createECDH, randomBytes } from 'node:crypto'
import { PassThrough } from 'node:stream'
import { decrypt } from 'http_ece'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { generateRequestDetails, generateVAPIDKeys } from 'web-push'
import { loadConfig } from '../src/config.js'
import { holdSession } from '../src/lib/auth.js'
import {
  buildPushPayload,
  classifyPushStatus,
  createVapidAuth,
  createWebPushTransport,
  DEFAULT_PUSH_HOSTS,
  isAllowedPushEndpoint,
  isApplePushEndpoint,
  MAX_PUSH_PAYLOAD_BYTES,
  PUSH_TOTAL_TIMEOUT_MS,
  pushTopic,
  validateVapidConfig,
} from '../src/lib/push.js'
import { MAX_SUBSCRIPTIONS_PER_USER } from '../src/modules/push/service.js'
import { hoursFromNow, registerUser, sessionCookie, useTestApp, waitForLocks } from './helpers.js'
import { addDevice, createFakePush } from './push-fake.js'

const vapid = { subject: 'mailto:helfer@example.org', ...generateVAPIDKeys() }
const push = createFakePush()
const ctx = useTestApp({
  pushTransport: push.transport,
  env: { VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey },
})
beforeEach(() => push.reset())

/** Ein echtes Schlüsselpaar wie im Browser (P-256), damit die Verschlüsselung prüfbar ist. */
function browserKeys() {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const auth = randomBytes(16)
  return { ecdh, auth, p256dh: ecdh.getPublicKey().toString('base64url'), authB64: auth.toString('base64url') }
}

function subscription(endpoint = `https://fcm.googleapis.com/fcm/send/${randomBytes(8).toString('hex')}`) {
  const k = browserKeys()
  return { endpoint, keys: { p256dh: k.p256dh, auth: k.authB64 } }
}

const installationId = () => crypto.randomUUID()

async function subscribe(cookie: string, sub = subscription(), installation = installationId()) {
  return ctx.app.inject({
    method: 'PUT',
    url: '/api/push/subscription',
    headers: { cookie },
    payload: { subscription: sub, installationId: installation },
  })
}

async function subs() {
  return ctx.db.selectFrom('push_subscription').selectAll().orderBy('created_at').execute()
}

describe('Erlaubte Push-Dienste (Schutz vor SSRF)', () => {
  it('nimmt die bekannten Dienste an', () => {
    for (const url of [
      'https://fcm.googleapis.com/fcm/send/abc',
      // Chrome außerhalb des Stable-Kanals
      'https://jmt17.google.com/fcm/send/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://web.push.apple.com/QGx9',
      'https://wns2-par02p.notify.windows.com/w/?token=abc',
    ]) {
      expect(isAllowedPushEndpoint(url), url).toBe(true)
    }
  })

  it('lehnt fremde Rechner, Tricks mit der Adresse und unverschlüsselte Verbindungen ab', () => {
    for (const url of [
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://fcm.googleapis.com:8443/fcm/send/abc',
      'https://evil.example/#.push.apple.com',
      'https://evil.example/?x=.push.apple.com',
      // Der Browser und Node lesen „\\“ hier wie „/“, der Rechner ist also evil.example.
      'https://evil.example\\.push.apple.com/x',
      'https://user:pw@fcm.googleapis.com/fcm/send/abc',
      'https://fcm.googleapis.com.evil.example/x',
      'https://jmt17.google.com.evil.example/fcm/send/abc',
      'https://evil.jmt17.google.com/fcm/send/abc',
      'https://www.google.com/fcm/send/abc',
      'https://push.apple.com.evil.example/x',
      'https://evilpush.apple.com.example/x',
      'https://127.0.0.1/x',
      'https://localhost/x',
      'kein-url',
      `https://fcm.googleapis.com/${'a'.repeat(2048)}`,
    ]) {
      expect(isAllowedPushEndpoint(url), url).toBe(false)
    }
    // Nur Unterdomains, nicht die Domain selbst bei Einträgen mit Punkt
    expect(isAllowedPushEndpoint('https://push.apple.com/x')).toBe(false)
  })

  it('übernimmt eine eigene Liste aus der Konfiguration', () => {
    const base = { DATABASE_URL: 'postgres://x' }
    expect(loadConfig(base).PUSH_ENDPOINT_HOSTS).toEqual([...DEFAULT_PUSH_HOSTS])
    const own = loadConfig({ ...base, PUSH_ENDPOINT_HOSTS: ' Push.Example.org, .svc.example ' }).PUSH_ENDPOINT_HOSTS
    expect(own).toEqual(['push.example.org', '.svc.example'])
    expect(isAllowedPushEndpoint('https://a.svc.example/x', own)).toBe(true)
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com/x', own)).toBe(false)
  })
})

describe('Nutzlast und Optionen', () => {
  const message = { title: 'Erinnerung: Hauptbar', body: 'Fr., 13.08. 18:00 Uhr', url: '/helfer', tag: 'assignment-1' }
  const notification = {
    title: 'Erinnerung: Hauptbar',
    body: 'Fr., 13.08. 18:00 Uhr',
    lang: 'de-DE',
    dir: 'ltr',
    navigate: 'https://helfer.example.org/helfer',
    tag: 'assignment-1',
    icon: 'https://helfer.example.org/icons/icon-192.png',
    data: { ack: 'abc', url: '/helfer' },
  }

  it('baut für Apple eine Declarative-Web-Push-Nachricht mit mutable außen und in notification', () => {
    const payload = JSON.parse(
      buildPushPayload(message, { publicUrl: 'https://helfer.example.org/', ackId: 'abc', declarative: true }),
    )
    expect(payload).toEqual({
      web_push: 8030,
      notification: { ...notification, mutable: true },
      mutable: true,
    })
  })

  it('baut für alle anderen Dienste dieselbe Nachricht ohne web_push und ohne mutable', () => {
    const payload = JSON.parse(
      buildPushPayload(message, { publicUrl: 'https://helfer.example.org/', ackId: 'abc', declarative: false }),
    )
    expect(payload).toEqual({ notification })
    // Ohne tag fehlt das Feld ganz.
    const { tag: _tag, ...untagged } = message
    const plain = buildPushPayload(untagged, {
      publicUrl: 'https://helfer.example.org',
      ackId: 'abc',
      declarative: false,
    })
    expect(JSON.parse(plain).notification).not.toHaveProperty('tag')
  })

  it('erkennt Apples Push-Dienst am Rechnernamen der Adresse', () => {
    expect(isApplePushEndpoint('https://web.push.apple.com/QGx9')).toBe(true)
    expect(isApplePushEndpoint('https://api.sandbox.push.apple.com/x')).toBe(true)
    for (const other of [
      'https://fcm.googleapis.com/fcm/send/abc',
      // Chrome außerhalb des Stable-Kanals
      'https://jmt17.google.com/fcm/send/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://wns2-par02p.notify.windows.com/w/?token=abc',
      'https://push.apple.com.evil.example/x',
      'https://evil.example/?x=.push.apple.com',
      'kein-url',
    ]) {
      expect(isApplePushEndpoint(other), other).toBe(false)
    }
  })

  it('kürzt zu lange Texte, damit die Nachricht klein bleibt', () => {
    for (const declarative of [true, false]) {
      const payload = buildPushPayload(
        { title: 'Titel', body: 'ä'.repeat(5000), url: '/helfer' },
        { publicUrl: 'https://helfer.example.org', ackId: crypto.randomUUID(), declarative },
      )
      expect(Buffer.byteLength(payload)).toBeLessThanOrEqual(MAX_PUSH_PAYLOAD_BYTES)
      expect(JSON.parse(payload).notification.body).toMatch(/…$/)
    }
  })

  it('bildet Topics aus 32 Hex-Zeichen, verschieden je Art der Nachricht', () => {
    const topic = pushTopic('reminder:7d3e0a35-2f61-4c55-9d2b-5d1f8b1f0f11')
    expect(topic).toMatch(/^[a-f0-9]{32}$/)
    expect(pushTopic('reminder:x')).not.toBe(pushTopic('assignment:x'))
  })

  it('ordnet die Antworten der Push-Dienste ein', () => {
    expect(classifyPushStatus(201)).toBe('accepted')
    expect(classifyPushStatus(202)).toBe('accepted')
    expect(classifyPushStatus(404)).toBe('gone')
    expect(classifyPushStatus(410)).toBe('gone')
    expect(classifyPushStatus(429)).toBe('transient')
    expect(classifyPushStatus(503)).toBe('transient')
    for (const status of [400, 401, 403, 413]) expect(classifyPushStatus(status)).toBe('rejected')
  })
})

describe('Versand über web-push', () => {
  it('verschlüsselt die Nutzlast so, dass nur das Gerät sie lesen kann (RFC 8291)', async () => {
    const k = browserKeys()
    const auth = createVapidAuth(vapid)
    const endpoint = 'https://updates.push.services.mozilla.com/wpush/v2/abc'
    const payload = buildPushPayload(
      { title: 'T', body: 'B', url: '/helfer' },
      { publicUrl: 'https://h.example', ackId: 'x', declarative: false },
    )
    const details = generateRequestDetails({ endpoint, keys: { p256dh: k.p256dh, auth: k.authB64 } }, payload, {
      TTL: 600,
      urgency: 'high',
      topic: pushTopic('a'),
      headers: { Authorization: auth(new URL(endpoint).origin) },
    })
    expect(details.headers).toMatchObject({
      TTL: 600,
      Urgency: 'high',
      Topic: pushTopic('a'),
      'Content-Encoding': 'aes128gcm',
      Authorization: expect.stringMatching(/^vapid t=.+, k=.+$/),
    })
    const plain = decrypt(details.body as Buffer, { version: 'aes128gcm', privateKey: k.ecdh, authSecret: k.authB64 })
    expect(plain.toString('utf8')).toBe(payload)
  })

  it('signiert das VAPID-Token je Push-Dienst nur alle 6 Stunden neu', () => {
    // web-push prüft exp gegen die echte Uhr (höchstens 24 Stunden), deshalb nur relativ zu jetzt verschieben.
    let now = Date.now()
    const auth = createVapidAuth(vapid, () => now)
    const a1 = auth('https://fcm.googleapis.com')
    expect(auth('https://fcm.googleapis.com')).toBe(a1)
    expect(auth('https://web.push.apple.com')).not.toBe(a1)
    now += 5 * 3600_000
    expect(auth('https://fcm.googleapis.com')).toBe(a1)
    now += 3600_000 + 1000
    expect(auth('https://fcm.googleapis.com')).not.toBe(a1)
  })

  it('übergibt TTL, Dringlichkeit, Topic, Zeitlimit und den zwischengespeicherten VAPID-Header', async () => {
    const send = vi.fn().mockResolvedValue({ statusCode: 201, body: '', headers: { ttl: '600' } })
    const transport = createWebPushTransport(vapid, { send })
    const target = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: 'p', auth: 'a' }
    const result = await transport(target, { payload: '{}', ttl: 600, urgency: 'high', topic: 'abc' })
    expect(result).toEqual({ kind: 'accepted', status: 201, ttl: null })
    const [sub, payload, options] = send.mock.calls[0] ?? []
    expect(sub).toEqual({ endpoint: target.endpoint, keys: { p256dh: 'p', auth: 'a' } })
    expect(payload).toBe('{}')
    expect(options).toEqual({
      TTL: 600,
      urgency: 'high',
      topic: 'abc',
      timeout: 10_000,
      headers: { Authorization: expect.stringMatching(/^vapid t=/) },
    })
    expect(options).not.toHaveProperty('vapidDetails')
  })

  it('meldet eine vom Dienst gekürzte Aufbewahrungsfrist', async () => {
    const send = vi.fn().mockResolvedValue({ statusCode: 201, body: '', headers: { ttl: '60' } })
    const transport = createWebPushTransport(vapid, { send })
    const target = { endpoint: 'https://web.push.apple.com/x', p256dh: 'p', auth: 'a' }
    expect(await transport(target, { payload: '{}', ttl: 600, urgency: 'normal' })).toEqual({
      kind: 'accepted',
      status: 201,
      ttl: 60,
    })
  })

  it('ordnet Fehler ein und liest den Grund aus der Antwort', async () => {
    const target = { endpoint: 'https://web.push.apple.com/x', p256dh: 'p', auth: 'a' }
    const request = { payload: '{}', ttl: 600, urgency: 'normal' as const }
    const fail = (statusCode: number, body = '') =>
      Object.assign(new Error('Received unexpected response code'), { statusCode, body, headers: {} })
    const cases: [unknown, unknown][] = [
      [fail(410, '{"reason":"Unregistered"}'), { kind: 'gone', status: 410, reason: 'Unregistered' }],
      [fail(404, '{"code":404,"errno":102}'), { kind: 'gone', status: 404, reason: 'errno 102' }],
      [fail(403, '{"reason":"BadJwtToken"}'), { kind: 'rejected', status: 403, reason: 'BadJwtToken' }],
      [fail(401, 'nicht JSON'), { kind: 'rejected', status: 401, reason: null }],
      [fail(503), { kind: 'transient', status: 503, reason: null }],
      [new Error('Socket timeout'), { kind: 'transient', status: null, reason: 'Socket timeout' }],
    ]
    for (const [err, expected] of cases) {
      const transport = createWebPushTransport(vapid, { send: vi.fn().mockRejectedValue(err) })
      expect(await transport(target, request)).toEqual(expected)
    }
  })

  it('wartet höchstens die Gesamtgrenze auf den Push-Dienst und wertet das als vorübergehend', async () => {
    // Ein Dienst, der die Verbindung offen hält, ohne zu antworten: Das Socket-Timeout allein griffe hier nicht.
    const send = vi.fn().mockReturnValue(new Promise(() => {}))
    const transport = createWebPushTransport(vapid, { send, totalTimeoutMs: 50 })
    const target = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: 'p', auth: 'a' }
    const started = Date.now()
    const result = await transport(target, { payload: '{}', ttl: 600, urgency: 'high' })
    expect(Date.now() - started).toBeLessThan(2000)
    expect(result).toEqual({ kind: 'transient', status: null, reason: 'Zeitüberschreitung nach 50 ms' })
    expect(PUSH_TOTAL_TIMEOUT_MS).toBe(15_000)

    // Eine Antwort innerhalb der Grenze kommt unverändert durch.
    const quick = createWebPushTransport(vapid, {
      send: vi.fn().mockResolvedValue({ statusCode: 201, body: '', headers: {} }),
      totalTimeoutMs: 50,
    })
    expect(await quick(target, { payload: '{}', ttl: 600, urgency: 'high' })).toMatchObject({ kind: 'accepted' })
  })

  it('hält die Gesamtgrenze auch ohne eigene Angabe ein', async () => {
    vi.useFakeTimers()
    try {
      const transport = createWebPushTransport(vapid, { send: vi.fn().mockReturnValue(new Promise(() => {})) })
      const target = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: 'p', auth: 'a' }
      const settled = vi.fn()
      const work = transport(target, { payload: '{}', ttl: 600, urgency: 'high' }).then(settled)
      await vi.advanceTimersByTimeAsync(PUSH_TOTAL_TIMEOUT_MS - 1)
      expect(settled).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(settled).toHaveBeenCalledWith(expect.objectContaining({ kind: 'transient', status: null }))
      await work
    } finally {
      vi.useRealTimers()
    }
  })

  it('prüft die VAPID-Angaben beim Start', () => {
    expect(() => validateVapidConfig(vapid)).not.toThrow()
    expect(() => validateVapidConfig({ ...vapid, subject: 'helfer@example.org' })).toThrow(/mailto/)
    expect(() => validateVapidConfig({ ...vapid, subject: 'https://localhost' })).toThrow(/localhost/)
    expect(() => validateVapidConfig({ ...vapid, subject: 'https://localhost:3000/kontakt' })).toThrow(/localhost/)
    expect(() => validateVapidConfig({ ...vapid, subject: 'mailto:user@localhost' })).toThrow(/localhost/)
    expect(() => validateVapidConfig({ ...vapid, subject: 'mailto:Admin@LOCALHOST?subject=Push' })).toThrow(/localhost/)
    // Nur der Rechnername localhost ist gemeint, nicht jede Adresse, in der das Wort vorkommt.
    expect(() => validateVapidConfig({ ...vapid, subject: 'mailto:localhost@example.org' })).not.toThrow()
    expect(() => validateVapidConfig({ ...vapid, subject: 'mailto:helfer@localhost.example.org' })).not.toThrow()
    expect(() => validateVapidConfig({ ...vapid, subject: 'https://localhost.example.org' })).not.toThrow()
    expect(() => validateVapidConfig({ ...vapid, privateKey: 'kaputt' })).toThrow()
    // Beide Schlüssel für sich gültig, aber aus verschiedenen Paaren.
    const { publicKey, privateKey } = generateVAPIDKeys()
    expect(() => validateVapidConfig({ ...vapid, publicKey })).toThrow(/gehören nicht zusammen/)
    expect(() => validateVapidConfig({ ...vapid, privateKey })).toThrow(/gehören nicht zusammen/)
  })
})

describe('Push-Abos der Geräte', () => {
  it('liefert den öffentlichen Schlüssel', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/push/key' })
    expect(res.json()).toEqual({ publicKey: vapid.publicKey })
  })

  it('speichert ein Abo nur mit Anmeldung und nur für erlaubte Dienste', async () => {
    const anonymous = await ctx.app.inject({
      method: 'PUT',
      url: '/api/push/subscription',
      payload: { subscription: subscription(), installationId: installationId() },
    })
    expect(anonymous.statusCode).toBe(401)

    const user = await registerUser(ctx.app)
    const evil = await subscribe(user.cookie, subscription('https://evil.example/#.push.apple.com'))
    expect(evil.statusCode).toBe(400)
    expect(evil.json().error.code).toBe('push_endpoint_not_allowed')
    const bad = await ctx.app.inject({
      method: 'PUT',
      url: '/api/push/subscription',
      headers: { cookie: user.cookie },
      payload: { subscription: { endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'zu kurz', auth: 'x' } } },
    })
    expect(bad.statusCode).toBe(400)

    expect((await subscribe(user.cookie)).statusCode).toBe(204)
    const [row] = await subs()
    expect(row).toMatchObject({ user_id: user.id, failure_count: 0, consecutive_unacked: 0 })
    expect(row?.last_seen_at).not.toBeNull()

    const me = await ctx.app.inject({ method: 'GET', url: '/api/me', headers: { cookie: user.cookie } })
    expect(me.json().user.pushDeviceCount).toBe(1)
  })

  it('lehnt Abo-Schlüssel ab, mit denen sich keine Nachricht verschlüsseln lässt', async () => {
    const user = await registerUser(ctx.app)
    const good = subscription()
    const withKeys = (keys: Partial<{ p256dh: string; auth: string }>) =>
      subscribe(user.cookie, { endpoint: good.endpoint, keys: { ...good.keys, ...keys } })
    const b64 = (bytes: Buffer) => bytes.toString('base64url')
    const point = Buffer.from(good.keys.p256dh, 'base64url')

    const rejected = {
      'p256dh mit 66 Bytes': { p256dh: b64(Buffer.concat([point, Buffer.from([1])])) },
      'p256dh mit 64 Bytes': { p256dh: b64(point.subarray(0, 64)) },
      'p256dh ohne 0x04 am Anfang': { p256dh: b64(Buffer.concat([Buffer.from([2]), point.subarray(1)])) },
      'auth mit 12 Bytes': { auth: b64(randomBytes(12)) },
      'auth mit 15 Bytes': { auth: b64(randomBytes(15)) },
      'auth mit 17 Bytes': { auth: b64(randomBytes(17)) },
    }
    for (const [name, keys] of Object.entries(rejected)) {
      expect((await withKeys(keys)).statusCode, name).toBe(400)
    }
    expect(await subs()).toHaveLength(0)

    expect((await withKeys({})).statusCode).toBe(204)
    // Browser liefern base64url ohne Füllzeichen, mit Füllzeichen bleibt es derselbe Schlüssel.
    expect((await withKeys({ auth: `${good.keys.auth}==` })).statusCode).toBe(204)
    expect(await subs()).toHaveLength(1)
  })

  it('löscht über die Kennung der App-Installation nur Abos des eigenen Kontos', async () => {
    const a = await registerUser(ctx.app)
    const install = installationId()
    const mine = subscription()
    await subscribe(a.cookie, mine, install)

    // Ein anderes Konto nennt dieselbe Kennung mit einem anderen Abo: Das Abo von A bleibt.
    const b = await registerUser(ctx.app)
    const theirs = subscription()
    expect((await subscribe(b.cookie, theirs, install)).statusCode).toBe(204)
    const rows = await subs()
    expect(rows.map((r) => [r.endpoint, r.user_id])).toEqual([
      [mine.endpoint, a.id],
      [theirs.endpoint, b.id],
    ])

    // Im eigenen Konto ersetzt ein neues Abo derselben Installation weiterhin das alte.
    const renewed = subscription()
    await subscribe(b.cookie, renewed, install)
    expect((await subs()).map((r) => [r.endpoint, r.user_id])).toEqual([
      [mine.endpoint, a.id],
      [renewed.endpoint, b.id],
    ])
  })

  it('ersetzt das alte Abo derselben App-Installation und übernimmt ein Gerät nach Kontowechsel', async () => {
    const a = await registerUser(ctx.app)
    const install = installationId()
    const first = subscription()
    await subscribe(a.cookie, first, install)
    const second = subscription()
    await subscribe(a.cookie, second, install)
    expect((await subs()).map((s) => s.endpoint)).toEqual([second.endpoint])

    // Anderes Konto auf demselben Gerät mit demselben Abo: Das Abo gehört jetzt diesem Konto.
    const b = await registerUser(ctx.app)
    await subscribe(b.cookie, second, install)
    const rows = await subs()
    expect(rows).toHaveLength(1)
    expect(rows[0]?.user_id).toBe(b.id)
  })

  it(`begrenzt die Geräte je Person auf ${MAX_SUBSCRIPTIONS_PER_USER}: die ältesten fallen weg, fremde bleiben`, async () => {
    const other = await registerUser(ctx.app)
    const foreign = subscription()
    await subscribe(other.cookie, foreign)
    const user = await registerUser(ctx.app)
    const mine = Array.from({ length: MAX_SUBSCRIPTIONS_PER_USER + 2 }, () => subscription())
    for (const sub of mine) await subscribe(user.cookie, sub)
    expect((await subs()).map((s) => s.endpoint)).toEqual([foreign, ...mine.slice(2)].map((s) => s.endpoint))
  })

  it('beginnt mit einem erneut gespeicherten Abo von vorn: neue Schlüssel, Zähler auf null', async () => {
    const user = await registerUser(ctx.app)
    const device = await addDevice(ctx.db, user.id, { consecutive_unacked: 3 })
    await ctx.db
      .updateTable('push_subscription')
      .set({
        failure_count: 4,
        first_rejected_at: hoursFromNow(-30),
        last_error: '403',
        last_seen_at: hoursFromNow(-48),
      })
      .where('id', '=', device.id)
      .execute()

    const again = subscription(device.endpoint)
    expect((await subscribe(user.cookie, again)).statusCode).toBe(204)
    const rows = await subs()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      id: device.id,
      p256dh: again.keys.p256dh,
      auth: again.keys.auth,
      failure_count: 0,
      first_rejected_at: null,
      consecutive_unacked: 0,
      last_error: null,
    })
    expect(new Date(rows[0]?.last_seen_at ?? 0).getTime()).toBeGreaterThan(Date.now() - 60_000)
  })

  it('nimmt ein Abo, das der Push-Dienst als erloschen gemeldet hat, nicht wieder an', async () => {
    const user = await registerUser(ctx.app)
    const sub = subscription()
    expect((await subscribe(user.cookie, sub)).statusCode).toBe(204)
    push.respond({ kind: 'gone', status: 410, reason: 'Unregistered' })
    const test = () =>
      ctx.app.inject({ method: 'POST', url: '/api/me/notifications/test', headers: { cookie: user.cookie } })
    expect((await test()).json()).toMatchObject({ push: 'no_subscription', email: 'sent' })
    expect(await subs()).toEqual([])

    // Der Browser gibt das erloschene Abo weiter aus, die App meldet es erneut.
    const again = await subscribe(user.cookie, sub)
    expect(again.statusCode).toBe(409)
    expect(again.json().error.code).toBe('push_endpoint_gone')
    expect(await subs()).toEqual([])
    // Nach dem Aus- und Einschalten hat das Gerät ein neues Abo. Zählen muss es auch, falls die Adresse dieselbe ist.
    expect((await subscribe(user.cookie, subscription(sub.endpoint))).statusCode).toBe(204)
    expect((await subscribe(user.cookie, subscription())).statusCode).toBe(204)
  })

  it.each([
    ['sich abmeldet', 'logout'],
    ['ihr Passwort auf einem anderen Gerät ändert', 'password'],
    ['ihr Konto löscht', 'delete'],
  ])('trägt kein Abo mehr ein, wenn die Person %s, während die Anfrage noch läuft', async (_name, action) => {
    const user = await registerUser(ctx.app)
    const { email, password } = user.body
    const login = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } })
    const other = sessionCookie(login)
    // Die Kopfzeilen sind da und die Sitzung ist erkannt, der Body fehlt noch.
    const body = new PassThrough()
    const pending = ctx.app.inject({
      method: 'PUT',
      url: '/api/push/subscription',
      headers: { cookie: user.cookie, 'content-type': 'application/json' },
      payload: body,
    })
    // inject() schickt die Anfrage erst, wenn jemand auf die Antwort wartet.
    const status = pending.then((res) => res.statusCode)
    await new Promise((resolve) => setTimeout(resolve, 100))
    const requests = {
      logout: { method: 'POST', url: '/api/auth/logout', headers: { cookie: user.cookie } },
      password: {
        method: 'POST',
        url: '/api/me/password',
        headers: { cookie: other },
        payload: { currentPassword: password, newPassword: 'ganz-neues-passwort' },
      },
      delete: { method: 'DELETE', url: '/api/me', headers: { cookie: other }, payload: { password } },
    } as const
    expect((await ctx.app.inject(requests[action as keyof typeof requests])).statusCode).toBe(204)
    body.end(JSON.stringify({ subscription: subscription(), installationId: installationId() }))

    expect(await status).toBe(401)
    expect(await subs()).toEqual([])
  })

  it.each([
    ['Abmelden', 'POST', '/api/auth/logout'],
    ['Löschen des Kontos', 'DELETE', '/api/me'],
  ] as const)(
    'entfernt beim %s auch ein Abo, das gerade eingetragen wird, ohne Verklemmung',
    async (_name, method, url) => {
      const user = await registerUser(ctx.app)
      const sub = subscription()
      // Das Eintragen hält Konto und Sitzung fest, die andere Anfrage trifft mitten hinein.
      let ending: Promise<{ statusCode: number }> | undefined
      await ctx.db.transaction().execute(async (trx) => {
        await holdSession(trx, {
          user: { id: user.id },
          cookies: Object.fromEntries([user.cookie.split('=')]),
        } as never)
        const payload = method === 'POST' ? { pushEndpoint: sub.endpoint } : { password: user.body.password }
        ending = ctx.app.inject({ method, url, headers: { cookie: user.cookie }, payload }).then((res) => res)
        await waitForLocks(ctx.db)
        await trx
          .insertInto('push_subscription')
          .values({
            user_id: user.id,
            endpoint: sub.endpoint,
            p256dh: 'p',
            auth: 'a',
            installation_id: installationId(),
          })
          .execute()
      })
      expect((await ending)?.statusCode).toBe(204)
      expect(await subs()).toEqual([])
    },
  )

  it('wartet beim Eintragen auf einen Passwortwechsel, ohne dass sich beide sperren', async () => {
    const user = await registerUser(ctx.app)
    let saving: Promise<{ statusCode: number }> | undefined
    // Dieselbe Reihenfolge wie beim Passwortwechsel: erst das Konto, dann die Sitzungen.
    await ctx.db.transaction().execute(async (trx) => {
      await trx.updateTable('app_user').set({ password_hash: 'neu' }).where('id', '=', user.id).execute()
      saving = subscribe(user.cookie).then((res) => res)
      await waitForLocks(ctx.db)
      await trx.deleteFrom('user_session').where('user_id', '=', user.id).execute()
    })
    expect((await saving)?.statusCode).toBe(401)
    expect(await subs()).toEqual([])
  })

  it('verarbeitet die Statusmeldung der App', async () => {
    const user = await registerUser(ctx.app)
    const install = installationId()
    const sub = subscription()
    await subscribe(user.cookie, sub, install)
    const state = (endpoint: string | null, permission = 'granted') =>
      ctx.app.inject({
        method: 'POST',
        url: '/api/push/state',
        headers: { cookie: user.cookie },
        payload: { installationId: install, endpoint, permission },
      })

    // Die Antwort nennt den öffentlichen Schlüssel des Servers, wie /push/key.
    expect((await state(sub.endpoint)).json()).toEqual({ known: true, publicKey: vapid.publicKey })
    // Neues Abo im Browser, das der Server noch nicht kennt: Das alte fällt weg, die App meldet das neue.
    const other = subscription()
    expect((await state(other.endpoint)).json()).toEqual({ known: false, publicKey: vapid.publicKey })
    expect(await subs()).toHaveLength(0)

    await subscribe(user.cookie, sub, install)
    // Erlaubnis entzogen: Abo dieses Geräts löschen, Schicht-Infos kommen dann per E-Mail.
    expect((await state(sub.endpoint, 'denied')).json()).toEqual({ known: false, publicKey: vapid.publicKey })
    expect(await subs()).toHaveLength(0)

    const anonymous = await ctx.app.inject({
      method: 'POST',
      url: '/api/push/state',
      payload: { installationId: install, endpoint: null, permission: 'default' },
    })
    expect(anonymous.statusCode).toBe(401)
  })

  it('löscht bei der Statusmeldung das Abo dieses Browsers, wenn es noch einem anderen Konto gehört', async () => {
    const a = await registerUser(ctx.app)
    const b = await registerUser(ctx.app)
    const shared = subscription()
    await subscribe(a.cookie, shared)
    const elsewhere = subscription()
    await subscribe(a.cookie, elsewhere)

    // B meldet sich auf dem Gerät an, ohne dass A sich abgemeldet hat, und die App meldet den Status für B.
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/push/state',
      headers: { cookie: b.cookie },
      payload: { installationId: installationId(), endpoint: shared.endpoint, permission: 'granted' },
    })
    expect(res.json()).toEqual({ known: false, publicKey: vapid.publicKey })
    // Das Gerät bekommt keine Nachrichten mehr für A. A's anderes Gerät bleibt.
    const rows = await subs()
    expect(rows.map((r) => [r.endpoint, r.user_id])).toEqual([[elsewhere.endpoint, a.id]])
  })

  it('löscht bei der Statusmeldung nur Abos des eigenen Kontos, auch bei fremder Kennung der App-Installation', async () => {
    const a = await registerUser(ctx.app)
    const b = await registerUser(ctx.app)
    const install = installationId()
    const mine = subscription()
    await subscribe(a.cookie, mine, install)

    // B nennt die Kennung von A, einmal ohne Abo und einmal mit einem anderen.
    for (const endpoint of [null, subscription().endpoint]) {
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/api/push/state',
        headers: { cookie: b.cookie },
        payload: { installationId: install, endpoint, permission: 'granted' },
      })
      expect(res.json()).toEqual({ known: false, publicKey: vapid.publicKey })
      expect((await subs()).map((r) => [r.endpoint, r.user_id])).toEqual([[mine.endpoint, a.id]])
    }
  })

  it('meldet ein Gerät ab, aber nur das eigene', async () => {
    const a = await registerUser(ctx.app)
    const b = await registerUser(ctx.app)
    const sub = subscription()
    await subscribe(a.cookie, sub)
    const byOther = await ctx.app.inject({
      method: 'POST',
      url: '/api/push/unsubscribe',
      headers: { cookie: b.cookie },
      payload: { endpoint: sub.endpoint },
    })
    expect(byOther.statusCode).toBe(204)
    expect(await subs()).toHaveLength(1)
    await ctx.app.inject({
      method: 'POST',
      url: '/api/push/unsubscribe',
      headers: { cookie: a.cookie },
      payload: { endpoint: sub.endpoint },
    })
    expect(await subs()).toHaveLength(0)
  })

  it('übernimmt ein vom Browser erneuertes Abo', async () => {
    const user = await registerUser(ctx.app)
    const install = installationId()
    const old = subscription()
    await subscribe(user.cookie, old, install)
    const renewed = subscription()
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/push/renew',
      headers: { cookie: user.cookie },
      payload: { oldEndpoint: old.endpoint, subscription: renewed },
    })
    expect(res.statusCode).toBe(204)
    const rows = await subs()
    expect(rows.map((r) => [r.endpoint, r.installation_id])).toEqual([[renewed.endpoint, install]])

    const unknown = await ctx.app.inject({
      method: 'POST',
      url: '/api/push/renew',
      headers: { cookie: user.cookie },
      payload: { oldEndpoint: 'https://fcm.googleapis.com/unbekannt', subscription: subscription() },
    })
    expect(unknown.statusCode).toBe(404)
  })

  it('erneuert kein fremdes Abo und keines auf einen nicht erlaubten Dienst', async () => {
    const a = await registerUser(ctx.app)
    const b = await registerUser(ctx.app)
    const old = subscription()
    await subscribe(a.cookie, old)
    const renew = (cookie: string, next: ReturnType<typeof subscription>) =>
      ctx.app.inject({
        method: 'POST',
        url: '/api/push/renew',
        headers: { cookie },
        payload: { oldEndpoint: old.endpoint, subscription: next },
      })

    expect((await renew(b.cookie, subscription())).statusCode).toBe(404)
    const internal = await renew(a.cookie, subscription('https://127.0.0.1/intern'))
    expect(internal.statusCode).toBe(400)
    expect(internal.json().error.code).toBe('push_endpoint_not_allowed')
    expect((await subs()).map((r) => [r.endpoint, r.user_id])).toEqual([[old.endpoint, a.id]])
  })

  it('antwortet auf Bestätigungen immer gleich', async () => {
    for (const payload of [{ id: crypto.randomUUID() }, { id: 'kein-token' }, {}]) {
      const res = await ctx.app.inject({ method: 'POST', url: '/api/push/ack', payload })
      expect(res.statusCode).toBe(204)
    }
  })
})

describe('Eigene Liste erlaubter Push-Dienste', () => {
  const own = useTestApp({
    pushTransport: push.transport,
    env: {
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      PUSH_ENDPOINT_HOSTS: 'push.example.org',
    },
  })

  it('gilt beim Speichern eines Abos statt der Standardliste', async () => {
    const user = await registerUser(own.app)
    const put = async (endpoint: string) =>
      (
        await own.app.inject({
          method: 'PUT',
          url: '/api/push/subscription',
          headers: { cookie: user.cookie },
          payload: { subscription: subscription(endpoint), installationId: installationId() },
        })
      ).statusCode
    expect(await put('https://push.example.org/x')).toBe(204)
    expect(await put('https://fcm.googleapis.com/fcm/send/x')).toBe(400)
  })
})

describe('Ohne VAPID-Schlüssel', () => {
  const plain = useTestApp()

  it('meldet Push als nicht eingerichtet', async () => {
    const key = await plain.app.inject({ method: 'GET', url: '/api/push/key' })
    expect(key.json()).toEqual({ publicKey: null })
    const user = await registerUser(plain.app)
    const state = await plain.app.inject({
      method: 'POST',
      url: '/api/push/state',
      headers: { cookie: user.cookie },
      payload: { installationId: installationId(), endpoint: subscription().endpoint, permission: 'granted' },
    })
    expect(state.json()).toEqual({ known: false, publicKey: null })
    const res = await plain.app.inject({
      method: 'PUT',
      url: '/api/push/subscription',
      headers: { cookie: user.cookie },
      payload: { subscription: subscription(), installationId: installationId() },
    })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('push_not_configured')
  })
})
