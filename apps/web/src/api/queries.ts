import type { AttendanceInput, DecisionInput } from '@roa/shared'
import {
  type Query,
  type QueryClient,
  type QueryKey,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { del as deleteStored } from 'idb-keyval'
import { currentPushEndpoint, disablePushOnDevice, reportPushState } from '../pwa/push'
import { ApiRequestError, del, get, patch, post, put } from './client'
import { forgetScans } from './scan-queue'
import type {
  Area,
  AvailabilitySlot,
  Festival,
  LeadArea,
  LeadAssignment,
  Me,
  MyAssignment,
  Shift,
  TestNotificationResult,
} from './types'

/** Schlüssel aller Abfragen an einer Stelle, damit Invalidierungen nichts übersehen. */
export const qk = {
  me: ['me'] as const,
  festival: ['festival'] as const,
  areas: ['areas'] as const,
  shifts: ['shifts'] as const,
  myShifts: ['me', 'shifts'] as const,
  qr: ['me', 'qr'] as const,
  availability: ['me', 'availability'] as const,
  preferences: ['me', 'preferences'] as const,
  leadArea: (areaId: number) => ['me', 'lead', areaId] as const,
}

/** Schlüssel des Offline-Speichers in IndexedDB. Gefüllt wird er in main.tsx. */
export const OFFLINE_CACHE_KEY = 'roa-query-cache'

/** Verbindung zu den anderen Tabs der App, null ohne BroadcastChannel */
let otherTabs: BroadcastChannel | null = null

/** Daten der angemeldeten Person: alles unter „me“ außer dem Konto selbst und der Plan mit den eigenen Eintragungen */
const isPersonal = ({ queryKey: [area, detail] }: Query) =>
  area === qk.shifts[0] || (area === qk.me[0] && detail !== undefined)

/** Ansicht eines Bereichs, den die Person nicht (mehr) leitet. Sie enthält Namen und Telefonnummern (LH-NF-04). */
export function isLostArea([area, detail, areaId]: QueryKey, me: Me | null): boolean {
  return area === qk.me[0] && detail === 'lead' && !(me?.isOrga || me?.leadAreaIds.includes(areaId as number))
}

function forgetPersonalData(qc: QueryClient): void {
  qc.removeQueries({ predicate: isPersonal })
  // Die Bereiche sind öffentlich, nennen Angemeldeten aber zusätzlich die Ansprechpartner (LH-F-62). Neu laden statt
  // entfernen, weil auch Seiten ohne Anmeldung sie gerade anzeigen können.
  void qc.resetQueries({ queryKey: qk.areas })
}

async function clearOfflineCache(): Promise<void> {
  try {
    await deleteStored(OFFLINE_CACHE_KEY)
  } catch {
    // IndexedDB nicht verfügbar: Dann gibt es auch keinen gespeicherten Stand.
  }
}

/**
 * Gemeinsame Stelle für jeden Kontowechsel: Anmelden, Registrieren, Abmelden, Löschen und eine vom Server beendete
 * Sitzung (`user` null). Danach darf weder diese App noch ein anderer Tab noch der Offline-Speicher Daten des
 * bisherigen Kontos zeigen, auch nicht nach sofortigem Neuladen.
 *
 * Alles läuft ohne Warten hintereinander: Der Offline-Speicher schreibt frühestens danach und damit nur den neuen
 * Stand. Kein `qc.clear()`, weil es angezeigte Komponenten nicht benachrichtigt.
 */
function replaceAccount(qc: QueryClient, user: Me | null): void {
  void clearOfflineCache()
  // Eine noch laufende Abfrage des Kontos stammt aus der Zeit davor und überschriebe das neue Konto.
  void qc.cancelQueries({ queryKey: qk.me, exact: true })
  qc.setQueryData(qk.me, user)
  forgetPersonalData(qc)
  otherTabs?.postMessage('account-changed')
}

const accountId = (qc: QueryClient) => qc.getQueryData<Me | null>(qk.me)?.id

/**
 * Übernimmt die Antwort auf eine Änderung an den eigenen Daten. `account` ist das Konto, für das sie gilt: Ist
 * inzwischen ein anderes angemeldet, gehört die Antwort nicht mehr hierher.
 * Eine noch laufende Abfrage derselben Daten kann den Stand vor dem Speichern tragen und zeigte ihn wieder an.
 */
function storeOwn<T>(qc: QueryClient, account: string | undefined, queryKey: readonly string[], data: T): void {
  if (!account || accountId(qc) !== account) return
  void qc.cancelQueries({ queryKey, exact: true })
  qc.setQueryData(queryKey, data)
}

/**
 * Lädt eigene Daten direkt vor dem Speichern. Wechselt dabei das Konto (in einem anderen Tab), bricht das Speichern ab:
 * Die Anfrage liefe schon mit der Sitzung der anderen Person und überschriebe deren Daten.
 */
async function loadBeforeSaving<T>(qc: QueryClient, load: () => Promise<T>): Promise<T> {
  const account = accountId(qc)
  const saved = await load()
  if (accountId(qc) !== account) throw new ApiRequestError(401, 'unauthorized')
  return saved
}

/** Nach dem Abmelden oder Löschen des Kontos. Endet nur die Sitzung, bleiben wartende Scans für die nächste Anmeldung. */
function forgetAccount(qc: QueryClient): void {
  const account = accountId(qc)
  if (account) void forgetScans(account)
  replaceAccount(qc, null)
}

/** Nach dem Anmelden oder Registrieren */
function signedIn(qc: QueryClient, user: Me): void {
  replaceAccount(qc, user)
  // Mit der vorigen Sitzung kann der Server auch das Push-Abo dieses Geräts gelöscht haben. Deshalb sofort melden, auch
  // wenn die App das Ende der Sitzung nicht bemerkt hat und noch eine frühere Meldung für diese Person kennt.
  void reportPushState(user.id, { force: true })
}

/**
 * Verbindet die App mit ihren anderen Tabs. Meldet einer einen Kontowechsel, verwirft dieser Tab die Daten des
 * bisherigen Kontos und fragt den Server nach dem neuen. Sonst schriebe er die alten Daten beim Wechsel in den
 * Hintergrund wieder in den gemeinsamen Offline-Speicher. Ohne BroadcastChannel bemerkt er den Wechsel erst beim
 * nächsten Laden des Kontos (useMe).
 */
export function syncAccountAcrossTabs(qc: QueryClient): void {
  try {
    otherTabs = new BroadcastChannel('roa.account')
  } catch {
    return
  }
  otherTabs.onmessage = () => {
    forgetPersonalData(qc)
    void qc.resetQueries({ queryKey: qk.me, exact: true })
  }
}

/**
 * Eigenes Konto. `alwaysFresh` lädt es beim Öffnen der Seite neu: Der Offline-Zwischenspeicher schreibt Änderungen
 * erst nach etwa einer Sekunde weg (throttleTime des Persisters). Wer direkt danach neu lädt, sähe sonst bis zu
 * fünf Minuten den alten Stand.
 */
export function useMe(options: { alwaysFresh?: boolean } = {}) {
  return useQuery({
    queryKey: qk.me,
    queryFn: async ({ client, signal }) => {
      const { user } = await get<{ user: Me | null }>('/auth/me')
      // Eine abgebrochene Abfrage ist überholt, z. B. durch eine Anmeldung, und darf nichts mehr verwerfen.
      if (signal.aborted) return user
      const before = client.getQueryData<Me | null>(qk.me)
      // Ohne Verbindung scheitert die Abfrage, statt null zu liefern. Der Offline-Stand bleibt dann erhalten.
      if (before && before.id !== user?.id) replaceAccount(client, user)
      else if (!user) client.removeQueries({ predicate: isPersonal })
      client.removeQueries({ predicate: (query) => isLostArea(query.queryKey, user) })
      return user
    },
    staleTime: options.alwaysFresh ? 0 : 5 * 60_000,
  })
}

export function useFestival() {
  return useQuery({
    queryKey: qk.festival,
    queryFn: async () => (await get<{ festival: Festival | null }>('/festival/current')).festival,
    staleTime: 10 * 60_000,
  })
}

export const fetchAreas = async () => (await get<{ areas: Area[] }>('/festival/areas')).areas

export function useAreas() {
  return useQuery({ queryKey: qk.areas, queryFn: fetchAreas, staleTime: 10 * 60_000 })
}

export function useShifts() {
  return useQuery({
    queryKey: qk.shifts,
    queryFn: async () => (await get<{ shifts: Shift[] }>('/shifts')).shifts,
    staleTime: 30_000,
  })
}

export function useMyShifts(enabled = true) {
  return useQuery({
    queryKey: qk.myShifts,
    queryFn: async () => (await get<{ assignments: MyAssignment[] }>('/me/shifts')).assignments,
    enabled,
    staleTime: 30_000,
  })
}

export function useQr(enabled = true) {
  return useQuery({
    queryKey: qk.qr,
    queryFn: async () => (await get<{ payload: string }>('/me/qr')).payload,
    enabled,
    // Bleibt im Offline-Speicher, damit der Code ohne Empfang angezeigt wird. Trotzdem bei jedem Öffnen nachladen: Auf
    // einem anderen Gerät erneuert, gilt der gespeicherte nicht mehr.
    gcTime: Number.POSITIVE_INFINITY,
  })
}

const fetchAvailability = async () => (await get<{ slots: AvailabilitySlot[] }>('/me/availability')).slots
const fetchPreferences = async () => (await get<{ areaIds: number[] }>('/me/preferences')).areaIds

export function useAvailability() {
  return useQuery({ queryKey: qk.availability, queryFn: fetchAvailability })
}

export function usePreferences() {
  return useQuery({ queryKey: qk.preferences, queryFn: fetchPreferences })
}

export const fetchLeadArea = (areaId: number) => get<LeadArea>(`/lead/areas/${areaId}`)

/**
 * Schichten eines Bereichs für die Bereichsleitung (LH-F-80). Lädt laufend nach, solange die Seite sichtbar ist: Andere
 * checken gleichzeitig ein.
 */
export function useLeadArea(areaId: number) {
  return useQuery({
    queryKey: qk.leadArea(areaId),
    queryFn: () => fetchLeadArea(areaId),
    refetchInterval: 30_000,
  })
}

/**
 * Trägt in die geladene Übersicht ein, was der Server gerade bestätigt hat, `null` entfernt die Einteilung. Scheitert das
 * Nachladen bei schwachem Empfang, stünde dort sonst weiter der alte Stand. Der Zeitpunkt des Ladens bleibt: Alles andere
 * ist nicht neuer.
 */
export function changeAssignment(
  qc: QueryClient,
  areaId: number,
  id: string,
  values: Partial<Omit<LeadAssignment, 'id'>> | null,
): void {
  const queryKey = qk.leadArea(areaId)
  const updatedAt = qc.getQueryState(queryKey)?.dataUpdatedAt
  const apply = (a: LeadAssignment) => (a.id !== id ? [a] : values ? [{ ...a, ...values }] : [])
  qc.setQueryData<LeadArea>(
    queryKey,
    (data) =>
      data && { ...data, shifts: data.shifts.map((s) => ({ ...s, assignments: s.assignments.flatMap(apply) })) },
    { updatedAt },
  )
}

/**
 * Lädt die Übersicht nach einer Änderung neu. Wer das Ergebnis abwartet, sieht danach den neuen Stand. Ohne Verbindung
 * gibt es nichts abzuwarten: TanStack Query hält das Nachladen an, bis das Gerät wieder online ist, und so lange fehlte
 * die Fehlermeldung.
 */
function useReload(areaId: number) {
  const qc = useQueryClient()
  return async (err: unknown) => {
    const reloaded = qc.invalidateQueries({ queryKey: qk.leadArea(areaId) })
    if (!(err instanceof ApiRequestError && err.code === 'network')) await reloaded
  }
}

/** Freigeben, ablehnen oder die Freigabe zurücknehmen (`null`, LH-F-14) */
export function useDecide(areaId: number) {
  const qc = useQueryClient()
  const reload = useReload(areaId)
  return useMutation({
    mutationFn: ({ id, approve }: { id: string } & DecisionInput) =>
      post<void>(`/lead/assignments/${id}/decision`, { approve }),
    onSuccess: (_data, { id, approve }) => {
      const status = approve ? 'confirmed' : 'pending_approval'
      changeAssignment(qc, areaId, id, approve === false ? null : { status })
      void reload(null)
    },
    // Gilt als laufend, bis die Übersicht den Grund zeigt, etwa dass schon jemand anderes entschieden hat.
    onError: reload,
  })
}

/** Check-in oder Schichtende von Hand. Gilt als laufend, bis die Übersicht den neuen Stand zeigt. */
export function useAttendance(areaId: number) {
  const reload = useReload(areaId)
  return useMutation({
    mutationFn: ({ id, ...input }: { id: string } & AttendanceInput) =>
      post<void>(`/lead/assignments/${id}/attendance`, input),
    onSettled: (_data, err) => reload(err),
  })
}

export function useLogin() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { email: string; password: string }) => post<{ user: Me }>('/auth/login', input),
    onSuccess: (data) => signedIn(qc, data.user),
  })
}

export function useRegister() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => post<{ user: Me }>('/auth/register', input),
    onSuccess: (data) => signedIn(qc, data.user),
  })
}

export function useLogout() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      // Zuerst auf dem Server abmelden. Er löscht dabei auch das Push-Abo dieses Geräts, damit es danach (z. B. als
      // geteiltes Gerät) nichts mehr bekommt. Das Sitzungs-Cookie kann nur der Server löschen. Scheitert die Anfrage,
      // bleibt deshalb alles, wie es ist: Die Sitzung gilt weiter, und die App darf sich nicht abgemeldet zeigen.
      const pushEndpoint = await currentPushEndpoint()
      await post<void>('/auth/logout', pushEndpoint ? { pushEndpoint } : undefined)
      await disablePushOnDevice({ tellServer: false, forgetDevice: true })
    },
    onSuccess: () => forgetAccount(qc),
  })
}

export function useSignup() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (shiftId: number) => post<{ assignment: { id: string; status: string } }>(`/shifts/${shiftId}/signup`),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: qk.shifts })
      void qc.invalidateQueries({ queryKey: qk.myShifts })
    },
  })
}

export function useCancelAssignment() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (assignmentId: string) => post<void>(`/assignments/${assignmentId}/cancel`),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: qk.shifts })
      void qc.invalidateQueries({ queryKey: qk.myShifts })
    },
  })
}

export function useUpdateProfile() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => patch<{ user: Me }>('/me', input),
    onSuccess: (data) => storeOwn(qc, data.user.id, qk.me, data.user),
  })
}

export function useSendTestNotification() {
  return useMutation({
    mutationFn: () => post<TestNotificationResult>('/me/notifications/test'),
  })
}

export function useChangePassword() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { currentPassword: string; newPassword: string }) => post<void>('/me/password', input),
    onSuccess: () => {
      // Der Server löscht mit dem Passwortwechsel alle Push-Abos der Person, auch das dieses Geräts. Deshalb sofort
      // neu melden, statt die nächste regelmäßige Meldung abzuwarten: Dabei trägt dieses Gerät sein Abo wieder ein.
      // Danach das Konto neu laden, weil sich die Zahl der Geräte mit Push geändert hat.
      const me = qc.getQueryData<Me | null>(qk.me)
      if (!me) return
      void reportPushState(me.id, { force: true }).then(() => qc.invalidateQueries({ queryKey: qk.me, exact: true }))
    },
  })
}

export function useDeleteAccount() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (password: string) => del<void>('/me', { password }),
    onSuccess: () => {
      // Die Abos löscht der Server mit dem Konto. Hier das Abo im Browser und die Gerätekennung entfernen.
      void disablePushOnDevice({ tellServer: false, forgetDevice: true })
      forgetAccount(qc)
    },
  })
}

/**
 * Speichert Änderungen an der Verfügbarkeit. Der Server ersetzt beim Speichern die ganze Liste, und die angezeigte kann
 * veraltet sein (Offline-Speicher, zweites Gerät). Deshalb zuerst seinen Stand holen und `change` darauf anwenden.
 */
export function useSaveAvailability() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (change: (saved: AvailabilitySlot[]) => AvailabilitySlot[]) =>
      put<{ slots: AvailabilitySlot[] }>('/me/availability', {
        slots: change(await loadBeforeSaving(qc, fetchAvailability)),
      }),
    onMutate: () => accountId(qc),
    onSuccess: (data, _change, account) => storeOwn(qc, account, qk.availability, data.slots),
  })
}

/** Speichert Änderungen an den Wunschbereichen, wie useSaveAvailability. */
export function useSavePreferences() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (change: (saved: number[]) => number[]) =>
      put<{ areaIds: number[] }>('/me/preferences', { areaIds: change(await loadBeforeSaving(qc, fetchPreferences)) }),
    onMutate: () => accountId(qc),
    onSuccess: (data, _change, account) => storeOwn(qc, account, qk.preferences, data.areaIds),
  })
}

export function useRotateQr() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => post<{ payload: string }>('/me/qr/rotate'),
    onMutate: () => accountId(qc),
    onSuccess: (data, _input, account) => storeOwn(qc, account, qk.qr, data.payload),
  })
}
