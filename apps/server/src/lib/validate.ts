import type { z } from 'zod'
import { ApiError } from './errors.js'

/** Prüft Eingaben gegen ein Zod-Schema. Bei Fehlern: HTTP 400 mit den Feldern, die nicht passen. */
export function parse<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data)
  if (!result.success) {
    const fields = result.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code }))
    throw new ApiError(400, 'validation_failed', { fields })
  }
  return result.data
}

/** Liest eine positive Ganzzahl aus einem Pfadparameter. */
export function intParam(value: unknown): number {
  const n = typeof value === 'string' && /^\d{1,9}$/.test(value) ? Number(value) : Number.NaN
  if (!Number.isInteger(n) || n <= 0) throw new ApiError(404, 'not_found')
  return n
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Liest eine UUID aus einem Pfadparameter. */
export function uuidParam(value: unknown): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new ApiError(404, 'not_found')
  return value.toLowerCase()
}
