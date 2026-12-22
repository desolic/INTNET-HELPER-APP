import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { currentPushEndpoint, disablePushOnDevice, reportPushState } from '../pwa/push'
import { del, get, patch, post, put } from './client'
import type { Area, AvailabilitySlot, Festival, Me, MyAssignment, Shift, TestNotificationResult } from './types'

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
}

/**
 * Eigenes Konto. `alwaysFresh` lädt es beim Öffnen der Seite neu: Der Offline-Zwischenspeicher schreibt Änderungen
 * erst nach etwa einer Sekunde weg (throttleTime des Persisters). Wer direkt danach neu lädt, sähe sonst bis zu
 * fünf Minuten den alten Stand.
 */
export function useMe(options: { alwaysFresh?: boolean } = {}) {
  return useQuery({
    queryKey: qk.me,
    queryFn: async () => (await get<{ user: Me | null }>('/auth/me')).user,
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

export function useAreas() {
  return useQuery({
    queryKey: qk.areas,
    queryFn: async () => (await get<{ areas: Area[] }>('/festival/areas')).areas,
    staleTime: 10 * 60_000,
  })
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
    // Der Code ändert sich nur beim Erneuern. Er bleibt im Offline-Speicher, damit er ohne Empfang angezeigt wird.
    staleTime: 24 * 60 * 60_000,
    gcTime: Number.POSITIVE_INFINITY,
  })
}

export function useAvailability() {
  return useQuery({
    queryKey: qk.availability,
    queryFn: async () => (await get<{ slots: AvailabilitySlot[] }>('/me/availability')).slots,
  })
}

export function usePreferences() {
  return useQuery({
    queryKey: qk.preferences,
    queryFn: async () => (await get<{ areaIds: number[] }>('/me/preferences')).areaIds,
  })
}

export function useLogin() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { email: string; password: string }) => post<{ user: Me }>('/auth/login', input),
    onSuccess: async (data) => {
      // Daten einer früher angemeldeten Person nicht weiterverwenden.
      qc.removeQueries({ queryKey: ['me'] })
      qc.setQueryData(qk.me, data.user)
      await qc.invalidateQueries({ queryKey: qk.shifts })
    },
  })
}

export function useRegister() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => post<{ user: Me }>('/auth/register', input),
    onSuccess: async (data) => {
      qc.removeQueries({ queryKey: ['me'] })
      qc.setQueryData(qk.me, data.user)
      await qc.invalidateQueries({ queryKey: qk.shifts })
    },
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
    onSuccess: () => {
      // Alle zwischengespeicherten Daten entfernen, auch im Offline-Speicher (geteilte Geräte).
      qc.clear()
      qc.setQueryData(qk.me, null)
    },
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
    onSuccess: (data) => qc.setQueryData(qk.me, data.user),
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
      if (me) void reportPushState(me.id, { force: true }).then(() => qc.invalidateQueries({ queryKey: qk.me }))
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
      qc.clear()
      qc.setQueryData(qk.me, null)
    },
  })
}

export function useSaveAvailability() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (slots: AvailabilitySlot[]) => put<{ slots: AvailabilitySlot[] }>('/me/availability', { slots }),
    onSuccess: (data) => qc.setQueryData(qk.availability, data.slots),
  })
}

export function useSavePreferences() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (areaIds: number[]) => put<{ areaIds: number[] }>('/me/preferences', { areaIds }),
    onSuccess: (data) => qc.setQueryData(qk.preferences, data.areaIds),
  })
}

export function useRotateQr() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => post<{ payload: string }>('/me/qr/rotate'),
    onSuccess: (data) => qc.setQueryData(qk.qr, data.payload),
  })
}
