/**
 * Typen für das npm-Paket http_ece 1.2.1 (nur für den Verschlüsselungstest). Das Paket liefert keine eigenen Typen mit.
 * Abgelesen an ece.js: decrypt(buffer, params) mit version, privateKey (ECDH-Objekt des Empfängers) und authSecret.
 * Bei aes128gcm steht der öffentliche Schlüssel des Absenders im Kopf der Nachricht (keyid).
 */
declare module 'http_ece' {
  import type { ECDH } from 'node:crypto'

  export interface EceParams {
    version?: 'aes128gcm' | 'aesgcm' | 'aesgcm128'
    privateKey?: ECDH
    authSecret?: string | Buffer
    dh?: string | Buffer
    key?: string | Buffer
    keyid?: string
  }

  export function decrypt(buffer: Buffer, params: EceParams): Buffer
}
