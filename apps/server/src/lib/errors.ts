import type { ErrorCode } from '@roa/shared'
import type { FastifyError, FastifyInstance } from 'fastify'

/** Fehler mit HTTP-Status und Fehlercode. Die Oberfläche übersetzt den Code in einen Text (LH-NF-07). */
export class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: ErrorCode,
    readonly details?: unknown,
  ) {
    super(code)
  }
}

export const notFound = () => new ApiError(404, 'not_found')
export const forbidden = () => new ApiError(403, 'forbidden')
export const unauthorized = () => new ApiError(401, 'unauthorized')

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError | ApiError, request, reply) => {
    if (err instanceof ApiError) {
      return reply.status(err.statusCode).send({ error: { code: err.code, details: err.details } })
    }
    if (err.statusCode === 429) {
      return reply.status(429).send({ error: { code: 'rate_limited' } })
    }
    if (err.validation || err.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE' || err.code === 'FST_ERR_CTP_EMPTY_JSON_BODY') {
      return reply.status(400).send({ error: { code: 'validation_failed' } })
    }
    if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
      return reply.status(err.statusCode).send({ error: { code: 'validation_failed' } })
    }
    request.log.error(err)
    return reply.status(500).send({ error: { code: 'internal_error' } })
  })
}
