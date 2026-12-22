/**
 * Typen für das npm-Paket web-push 4.0.0. Das Paket liefert keine eigenen Typen mit. Hier steht nur, was die App nutzt,
 * abgelesen am Quelltext (src/index.js, src/web-push-lib.js, src/vapid-helper.js, src/web-push-error.js).
 */
declare module 'web-push' {
  export interface PushSubscriptionInput {
    endpoint: string
    keys: { p256dh: string; auth: string }
  }

  export interface RequestOptions {
    headers?: Record<string, string>
    vapidDetails?: { subject: string; publicKey: string; privateKey: string } | null
    TTL?: number
    contentEncoding?: 'aes128gcm' | 'aesgcm'
    urgency?: 'very-low' | 'low' | 'normal' | 'high'
    topic?: string
    timeout?: number
  }

  export interface RequestDetails {
    method: 'POST'
    headers: Record<string, string | number>
    body: Buffer | null
    endpoint: string
  }

  export interface SendResult {
    statusCode: number
    body: string
    headers: Record<string, string | string[] | undefined>
  }

  export class WebPushError extends Error {
    statusCode: number
    headers: Record<string, string | string[] | undefined>
    body: string
    endpoint: string
  }

  export function sendNotification(
    subscription: PushSubscriptionInput,
    payload?: string | Buffer | null,
    options?: RequestOptions,
  ): Promise<SendResult>

  export function generateRequestDetails(
    subscription: PushSubscriptionInput,
    payload?: string | Buffer | null,
    options?: RequestOptions,
  ): RequestDetails

  export function getVapidHeaders(
    audience: string,
    subject: string,
    publicKey: string,
    privateKey: string,
    contentEncoding: 'aes128gcm' | 'aesgcm',
    expiration?: number,
  ): { Authorization: string; 'Crypto-Key'?: string }

  export function generateVAPIDKeys(): { publicKey: string; privateKey: string }
}
