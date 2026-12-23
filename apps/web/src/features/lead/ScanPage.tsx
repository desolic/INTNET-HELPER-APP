import { type AttendanceInput, HELPER_QR_PREFIX } from '@roa/shared'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useAttendance, useDecide, useLeadArea, useMe } from '../../api/queries'
import { dismissScan, type QueuedScan, queueScan } from '../../api/scan-queue'
import type { Area, ScanResult } from '../../api/types'
import { Button, ErrorMessage, NotLoaded } from '../../components/ui'
import { formatTime, formatTimeRange } from '../../lib/format'
import { sha256 } from '../../lib/hash'
import { LoadedAt, useServerNow } from './AreaOverview'
import { RejectedScans } from './RejectedScans'
import { ShiftCard } from './ShiftCard'
import { type ScanErrorDetails, useScanErrorText } from './scan-text'
import { useOwnScans } from './scans'
import { groupShifts } from './status'
import { useCamera } from './use-camera'
import { useQrReader } from './use-qr-reader'

/** foreign: ein QR-Code, der keinem Helferkonto gehört, z. B. der eines Plakats */
type Seen = QueuedScan | 'foreign' | null

/**
 * Check-in und Schichtende per QR-Code (LH-F-82). Füllt den ganzen Bildschirm (.scanner in styles.css): oben die Kamera,
 * darunter die laufenden und nächsten Schichten für Einträge von Hand, etwa wenn ein Handy leer ist.
 */
export function ScanPage({ area }: { area: Area }) {
  const { t } = useTranslation()
  const accountId = useMe().data?.id
  const query = useLeadArea(area.id)
  const now = useServerNow(query)
  const [seen, setSeen] = useState<Seen>(null)
  const clientId = seen && seen !== 'foreign' ? seen.clientId : undefined

  const submit = async (qrPayload: string) => {
    if (!accountId) return
    const scannedAt = Date.now()
    const qrHash = await sha256(qrPayload)
    const people = query.data?.shifts.flatMap((s) => s.assignments)
    const displayName = people?.find((p) => p.qrHash === qrHash)?.displayName ?? null
    const scan = {
      clientId: crypto.randomUUID(),
      accountId,
      areaId: area.id,
      qrPayload,
      qrHash,
      displayName,
      scannedAt,
    }
    setSeen(scan)
    // Das iPhone kennt kein Vibrieren.
    navigator.vibrate?.(80)
    await queueScan(scan)
  }
  const onCode = (text: string) => {
    if (text.startsWith(HELPER_QR_PREFIX)) void submit(text)
    else setSeen('foreign')
  }

  // Ein abgelehnter Scan ist gesehen, sobald der nächste an der Reihe ist oder die Person den Scanner verlässt.
  useEffect(() => {
    if (clientId) return () => void dismissScan(clientId)
  }, [clientId])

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
        <Camera onCode={onCode} />
        {/* Steht immer im Dokument, nur der Inhalt wechselt: So lesen Vorleseprogramme jedes Ergebnis vor. */}
        <div className="scanner-result" role="status" aria-atomic="true">
          {seen === 'foreign' && <p>{t('lead.scan.foreign')}</p>}
          {seen === null && <p>{t('lead.scan.hint')}</p>}
          {seen && seen !== 'foreign' && <Result key={seen.clientId} scan={seen} onAgain={submit} />}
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

function Camera({ onCode }: { onCode: (text: string) => void }) {
  const { t } = useTranslation()
  const { stream, state, start } = useCamera()
  const video = useRef<HTMLVideoElement>(null)
  const noReader = useQrReader(video, stream, onCode)
  useEffect(() => {
    if (!video.current || !stream) return
    video.current.srcObject = stream
    video.current.play().catch(() => undefined)
  }, [stream])
  if (stream) {
    return (
      <>
        <video key={stream.id} ref={video} playsInline muted autoPlay aria-label={t('lead.scan.camera')} />
        {noReader && <p className="scanner-note">{t('lead.scan.noReader')}</p>}
        {/* Ein schwarzes Bild nach dem Zurückkehren meldet iOS nicht als Fehler (WebKit-Bug 310349). */}
        <Button className="scanner-restart" variant="secondary" onClick={() => void start()}>
          {t('lead.scan.restart')}
        </Button>
      </>
    )
  }
  return (
    <div className="scanner-off">
      <p>{t(`lead.scan.state.${state}`)}</p>
      {state !== 'starting' && (
        <Button onClick={() => void start()}>{t(state === 'paused' ? 'lead.scan.resume' : 'common.retry')}</Button>
      )}
    </div>
  )
}

/** Ergebnis des letzten Scans mit den Einträgen, die sich daraus ergeben */
function Result({ scan, onAgain }: { scan: QueuedScan; onAgain: (qrPayload: string) => Promise<void> }) {
  const { t } = useTranslation()
  const { rejected, answer } = useOwnScans()
  const attendance = useAttendance(scan.areaId)
  const decide = useDecide(scan.areaId)
  const errorText = useScanErrorText()
  /** Was nach dem Scan von Hand geändert wurde */
  const [changed, setChanged] = useState<AttendanceInput | null>(null)

  const button = (label: string, id: string, input: AttendanceInput) => (
    <Button
      variant="secondary"
      busy={attendance.isPending}
      onClick={() => attendance.mutate({ id, ...input }, { onSuccess: () => setChanged(input) })}
    >
      {label}
    </Button>
  )

  const refused = rejected.find((s) => s.clientId === scan.clientId)
  const result = answer?.clientId === scan.clientId ? answer.result : null
  const at = formatTime(new Date(scan.scannedAt))
  if (changed) {
    const name = result?.assignment.displayName ?? (refused && errorText(refused).name)
    return <Message kind="info" name={name} text={t(changed.undo ? 'lead.scan.undone' : 'lead.scan.checkedOut')} />
  }
  if (result) {
    const { id, checkedOutAt } = result.assignment
    return (
      <Message
        kind={result.action ? 'success' : 'info'}
        name={result.assignment.displayName}
        text={resultText(t, result)}
        error={attendance.error}
      >
        {!result.action && !checkedOutAt
          ? button(t('lead.scan.leaving'), id, { type: 'check_out' })
          : button(t('lead.undo'), id, { type: checkedOutAt ? 'check_out' : 'check_in', undo: true })}
      </Message>
    )
  }
  if (refused) {
    const { name, text } = errorText(refused)
    const { assignmentId } = (refused.error?.details ?? {}) as ScanErrorDetails
    const approve = (id: string) =>
      decide.mutate({ id, approve: true }, { onSuccess: () => void onAgain(scan.qrPayload) })
    return (
      <Message kind="error" name={name} text={text} error={attendance.error ?? decide.error}>
        {assignmentId &&
          (refused.error?.code === 'assignment_not_approved' ? (
            <Button variant="secondary" busy={decide.isPending} onClick={() => approve(assignmentId)}>
              {t('lead.approve')}
            </Button>
          ) : (
            button(t('lead.wasHere'), assignmentId, { type: 'check_out' })
          ))}
      </Message>
    )
  }
  return <Message kind="info" name={scan.displayName} text={t('lead.scan.queued', { time: at })} />
}

function resultText(t: ReturnType<typeof useTranslation>['t'], { action, assignment }: ScanResult): string {
  const { checkedInAt, checkedOutAt, startsAt, endsAt } = assignment
  const time = formatTime(checkedOutAt ?? checkedInAt ?? startsAt)
  const shift = formatTimeRange(startsAt, endsAt)
  if (action) return t(`lead.scan.done.${action}`, { time, shift })
  return t(checkedOutAt ? 'lead.scan.already.check_out' : 'lead.scan.already.check_in', { time, shift })
}

const SYMBOLS = { success: '✓', info: 'ℹ', error: '✕' }

function Message({
  kind,
  name,
  text,
  error,
  children,
}: {
  kind: keyof typeof SYMBOLS
  name?: string | null
  text: string
  error?: unknown
  children?: React.ReactNode
}) {
  return (
    <div className={`scan-message scan-${kind}`}>
      <span className="scan-symbol" aria-hidden="true">
        {SYMBOLS[kind]}
      </span>
      <div>
        {name && <strong>{name}</strong>}
        <p>{text}</p>
      </div>
      {children}
      <ErrorMessage error={error} />
    </div>
  )
}
