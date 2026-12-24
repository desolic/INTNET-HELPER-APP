import { type AttendanceInput, HELPER_QR_PATTERN } from '@roa/shared'
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useAttendance, useDecide, useLeadArea, useMe } from '../../api/queries'
import { dismissScan, dismissScansOf, type QueuedScan, queueScan, retryScansOf } from '../../api/scan-queue'
import type { Area, ScanResult } from '../../api/types'
import { useToast } from '../../components/Toast'
import { Button, ErrorMessage, NotLoaded, useErrorText } from '../../components/ui'
import { formatTime, formatTimeRange } from '../../lib/format'
import { sha256 } from '../../lib/hash'
import { LoadedAt, useServerNow } from './AreaOverview'
import { RejectedScans } from './RejectedScans'
import { ShiftCard } from './ShiftCard'
import { SteadyButton } from './SteadyButton'
import { useRefusal } from './scan-text'
import { useOwnScans } from './scans'
import { groupShifts } from './status'
import { useCamera } from './use-camera'
import { useQrReader } from './use-qr-reader'

/** foreign: ein QR-Code, der keinem Helferkonto gehört, z. B. der eines Plakats */
type Seen = QueuedScan | 'foreign' | null

/**
 * So lange muss eine Ablehnung zu sehen gewesen sein, damit der nächste Scan sie erledigt. Kommt er früher, steht sie
 * danach in der Liste, bis jemand sie abhakt.
 */
const READ_MS = 3_000

/**
 * Check-in und Schichtende per QR-Code (LH-F-82). Füllt den ganzen Bildschirm (.scanner in styles.css): oben die Kamera,
 * darunter die laufenden und nächsten Schichten für Einträge von Hand, etwa wenn ein Handy leer ist.
 */
export function ScanPage({ area }: { area: Area }) {
  const { t } = useTranslation()
  const accountId = useMe().data?.id
  const query = useLeadArea(area.id)
  const now = useServerNow(query)
  const { rejected } = useOwnScans(area.id)
  const [seen, setSeen] = useState<Seen>(null)
  const clientId = seen && seen !== 'foreign' ? seen.clientId : undefined
  /** Letzte Ablehnung, zu der jemand einen Knopf getippt hat */
  const tried = useRef<QueuedScan['error']>(undefined)

  const dismissRead = () => {
    const refusal = rejected.find((s) => s.clientId === clientId)
    // Erst erledigt, wenn der Knopf gewirkt hat. Bis dahin steht sie in der Liste, auch nach einem Neustart der App.
    if (!refusal?.error || refusal.error.at === tried.current?.at) return
    if (Date.now() - refusal.error.at >= READ_MS) void dismissScan(refusal.clientId)
  }
  const onLeave = useEffectEvent(dismissRead)
  useEffect(() => () => onLeave(), [])

  const submit = async (qrPayload: string) => {
    if (!accountId) return
    const scannedAt = Date.now()
    const qrHash = await sha256(qrPayload)
    const people = query.data?.shifts.flatMap((s) => s.assignments)
    const displayName = people?.find((p) => p.qrHash === qrHash)?.displayName ?? null
    const ids = { clientId: crypto.randomUUID(), accountId, areaId: area.id }
    const scan = { ...ids, qrPayload, qrHash, displayName, scannedAt }
    dismissRead()
    setSeen(scan)
    // Das iPhone kennt kein Vibrieren.
    navigator.vibrate?.(80)
    await queueScan(scan)
  }
  const onCode = (text: string) => {
    if (HELPER_QR_PATTERN.test(text)) return void submit(text)
    // Ein Plakat im Bild erledigt keine Ablehnung. Sie steht danach in der Liste.
    setSeen('foreign')
  }

  const video = useRef<HTMLVideoElement>(null)
  const { stream, state, start } = useCamera()
  const noReader = useQrReader(video, stream, onCode)
  useEffect(() => {
    if (!video.current || !stream) return
    video.current.srcObject = stream
    video.current.play().catch(() => undefined)
  }, [stream])

  const data = query.data
  const groups = data && groupShifts(data.shifts, now)
  return (
    <section className="scanner">
      <header className="scanner-bar">
        <h1>{t('lead.scan.title', { area: area.name })}</h1>
        <Link className="btn btn-secondary" to={`/bereich/${area.id}`}>
          {t('lead.scan.close')}
        </Link>
      </header>
      <div className="scanner-camera">
        {stream && <video key={stream.id} ref={video} playsInline muted autoPlay aria-label={t('lead.scan.camera')} />}
        {/* Beide Meldebereiche stehen immer im Dokument, nur der Inhalt wechselt: So lesen Vorleseprogramme ihn vor. */}
        <div className={stream ? 'scanner-note' : 'scanner-off'}>
          <div role="status">
            {!stream && <p>{t(`lead.scan.state.${state}`)}</p>}
            {stream && noReader && <p>{t('lead.scan.noReader')}</p>}
          </div>
          {!stream && state !== 'starting' && (
            <Button onClick={() => void start()}>{t(state === 'paused' ? 'lead.scan.resume' : 'common.retry')}</Button>
          )}
        </div>
        {/* Ein schwarzes Bild nach dem Zurückkehren meldet iOS nicht als Fehler (WebKit-Bug 310349). */}
        {stream && (
          <Button className="scanner-restart" variant="secondary" onClick={() => void start()}>
            {t('lead.scan.restart')}
          </Button>
        )}
        <div className="scanner-result" role="status" aria-atomic="true">
          {seen === 'foreign' && <p>{t('lead.scan.foreign')}</p>}
          {seen === null && stream && !noReader && <p>{t('lead.scan.hint')}</p>}
          {seen && seen !== 'foreign' && (
            <Result
              key={seen.clientId}
              scan={seen}
              now={now}
              onTry={(refusal) => {
                tried.current = refusal
              }}
            />
          )}
        </div>
      </div>
      <div className="scanner-list">
        <RejectedScans areaId={area.id} except={clientId} />
        {!data && <NotLoaded query={query} />}
        {data && <LoadedAt area={data} now={now} />}
        {data &&
          groups &&
          [...groups.now, ...groups.next].map((s) => <ShiftCard key={s.id} area={data} shift={s} now={now} />)}
      </div>
    </section>
  )
}

interface ResultProps {
  scan: QueuedScan
  now: number
  /** Meldet, zu welcher Ablehnung jemand einen Knopf getippt hat. */
  onTry: (refusal: QueuedScan['error']) => void
}

/** Ergebnis des letzten Scans mit den Einträgen, die sich daraus ergeben */
function Result({ scan, now, onTry }: ResultProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const errorText = useErrorText()
  const { waiting, rejected, answers } = useOwnScans()
  const attendance = useAttendance(scan.areaId)
  const decide = useDecide(scan.areaId)
  const refusalOf = useRefusal()
  /** Was nach dem Scan von Hand geändert wurde */
  const [changed, setChanged] = useState<{ id: string; name: string; input: AttendanceInput } | null>(null)

  const isShown = useRef(false)
  useEffect(() => {
    isShown.current = true
    return () => {
      isShown.current = false
    }
  }, [])

  // Beide gehen mit mutateAsync auch dann zu Ende, wenn inzwischen der nächste Scan angezeigt wird.
  const change = async (id: string, name: string, input: AttendanceInput) => {
    await attendance.mutateAsync({ id, ...input })
    setChanged({ id, name, input })
  }
  const wasHere = async (id: string, name: string) => {
    await change(id, name, { type: 'check_out' })
    await dismissScansOf(id)
  }
  const approve = async (id: string) => {
    await decide.mutateAsync({ id, approve: true })
    // Den Scan neu einreihen, falls ihn inzwischen jemand abgehakt hat. Er zählt mit seiner ursprünglichen Zeit.
    await Promise.all([retryScansOf(id), queueScan(scan)])
  }
  const refused = rejected.find((s) => s.clientId === scan.clientId)
  const button = (label: string, name: string, run: () => Promise<void>) => (
    <SteadyButton
      key={label}
      variant="secondary"
      busy={attendance.isPending || decide.isPending}
      onClick={() => {
        onTry(refused?.error)
        run().catch((err) => {
          // Den Fehler zeigt sonst `error` an, aber vielleicht ist inzwischen schon der nächste Scan zu sehen.
          if (!isShown.current) toast(t('lead.scan.failed', { label, name, error: errorText(err) }))
        })
      }}
    >
      {label}
    </SteadyButton>
  )
  const undo = (id: string, name: string, type: AttendanceInput['type']) =>
    button(t('lead.undo'), name, () => change(id, name, { type, undo: true }))
  const error = attendance.error ?? decide.error

  if (changed) {
    const { id, name, input } = changed
    return (
      <Message kind="info" name={name} text={t(input.undo ? 'lead.scan.undone' : 'lead.scan.checkedOut')} error={error}>
        {!input.undo && undo(id, name, input.type)}
      </Message>
    )
  }
  const result = answers[scan.clientId]
  if (result) {
    const { id, displayName, startsAt, checkedInAt, checkedOutAt } = result.assignment
    // Erneut gesendet, nachdem jemand den Eintrag dieses Scans zurückgenommen hat
    if (!checkedInAt) return <Message kind="info" name={displayName} text={t('lead.scan.undone')} />
    // Vor Beginn gibt es noch kein Schichtende, da hilft nur Zurücknehmen.
    const canLeave = !result.action && !checkedOutAt && Date.parse(startsAt) <= now
    return (
      <Message kind={result.action ? 'success' : 'info'} name={displayName} text={resultText(t, result)} error={error}>
        {canLeave
          ? button(t('lead.scan.leaving'), displayName, () => change(id, displayName, { type: 'check_out' }))
          : undo(id, displayName, checkedOutAt ? 'check_out' : 'check_in')}
      </Message>
    )
  }
  if (refused) {
    const { name, text, remedy } = refusalOf(refused)
    return (
      <Message kind="error" name={name} text={text} error={error}>
        {remedy?.kind === 'approve' && button(t('lead.approve'), name, () => approve(remedy.assignmentId))}
        {remedy?.kind === 'wasHere' && button(t('lead.wasHere'), name, () => wasHere(remedy.assignmentId, name))}
      </Message>
    )
  }
  // Hat ein anderer Tab den Scan gesendet, kennt nur der die Antwort.
  const isWaiting = waiting.some((s) => s.clientId === scan.clientId)
  const text = isWaiting ? t('lead.scan.queued', { time: formatTime(new Date(scan.scannedAt)) }) : t('lead.scan.sent')
  return <Message kind="info" name={scan.displayName} text={text} />
}

function resultText(t: ReturnType<typeof useTranslation>['t'], { action, assignment }: ScanResult): string {
  const { checkedInAt, checkedOutAt, startsAt, endsAt } = assignment
  // Ein nachgereichter Check-in kann das Schichtende gleich mit eintragen.
  const time = formatTime((action === 'check_in' ? checkedInAt : checkedOutAt) ?? checkedInAt ?? startsAt)
  const shift = formatTimeRange(startsAt, endsAt)
  if (action) return t(`lead.scan.done.${action}`, { time, shift })
  return t(checkedOutAt ? 'lead.scan.already.check_out' : 'lead.scan.already.check_in', { time, shift })
}

const SYMBOLS = { success: '✓', info: 'ℹ', error: '✕' }

interface MessageProps {
  kind: keyof typeof SYMBOLS
  name?: string | null
  text: string
  error?: unknown
  children?: ReactNode
}

function Message({ kind, name, text, error, children }: MessageProps) {
  return (
    <div className={`scan-message scan-${kind}`}>
      <span className="scan-symbol" aria-hidden="true">
        {SYMBOLS[kind]}
      </span>
      <div className="scan-text">
        {name && <strong>{name}</strong>}
        <p>{text}</p>
      </div>
      <ErrorMessage error={error} />
      {children && <div className="scan-actions">{children}</div>}
    </div>
  )
}
