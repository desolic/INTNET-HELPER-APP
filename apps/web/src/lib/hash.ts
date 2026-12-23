/** SHA-256 als Hex-Text. Braucht wie die Kamera eine sichere Verbindung (HTTPS oder localhost). */
export async function sha256(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
