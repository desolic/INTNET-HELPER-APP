import { EventEmitter } from 'node:events'

/**
 * Ereignisse innerhalb des Servers. Module wie Push oder der Einteilungs-Algorithmus hören darauf,
 * ohne dass die auslösenden Module sie kennen müssen.
 */
export interface AppEvents {
  'assignment.created': {
    assignmentId: string
    shiftId: number
    userId: string
    status: string
    /** Wer eingeteilt hat: 'self' = selbst eingetragen, sonst Orga, Vorschlag oder Notfall (LH-F-25, LH-F-26) */
    source: 'self' | 'proposal' | 'emergency' | 'orga'
  }
  'assignment.cancelled': { assignmentId: string; shiftId: number; userId: string; byUserId: string }
  'assignment.decided': { assignmentId: string; shiftId: number; userId: string; approved: boolean }
  /** Freigabe zurückgenommen, die Entscheidung steht wieder aus */
  'assignment.reopened': { assignmentId: string; shiftId: number; userId: string }
  'assignment.checked_in': { assignmentId: string; shiftId: number; userId: string }
  'news.published': { newsId: number; sendPush: boolean }
}

export class AppEventBus {
  private readonly emitter = new EventEmitter()

  emit<K extends keyof AppEvents>(event: K, payload: AppEvents[K]): void {
    // Fehler in Zuhörern dürfen die auslösende Anfrage nicht abbrechen.
    for (const listener of this.emitter.listeners(event)) {
      Promise.resolve()
        .then(() => (listener as (p: AppEvents[K]) => unknown)(payload))
        .catch((err) => this.onError(err))
    }
  }

  on<K extends keyof AppEvents>(event: K, listener: (payload: AppEvents[K]) => unknown): void {
    this.emitter.on(event, listener)
  }

  onError: (err: unknown) => void = (err) => console.error(err)
}
