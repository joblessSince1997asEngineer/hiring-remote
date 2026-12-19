/**
 * Error type for the mobile API (/api/mobile/v1).
 *
 * Every failure is returned as:
 *   { "error": { "code": "SOME_CODE", "message": "Human readable text", "details": { ... } } }
 * `code` is stable and meant for app logic; `message` is safe to show to users.
 */

export type ApiErrorCode =
  | 'BAD_REQUEST'
  | 'VALIDATION_ERROR'
  | 'UNAUTHENTICATED'
  | 'INVALID_TOKEN'
  | 'TOKEN_EXPIRED'
  | 'INVALID_CREDENTIALS'
  | 'ACCOUNT_SUSPENDED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'INVALID_STATE'
  | 'RATE_LIMITED'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'PAYMENT_FAILED'
  | 'SERVICE_UNAVAILABLE'
  | 'INTERNAL_ERROR'

export class ApiError extends Error {
  readonly status: number
  readonly code: ApiErrorCode
  readonly details?: Record<string, unknown>
  readonly headers?: Record<string, string>

  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    details?: Record<string, unknown>,
    headers?: Record<string, string>
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
    this.headers = headers
  }
}

export const badRequest = (message: string, details?: Record<string, unknown>) =>
  new ApiError(400, 'BAD_REQUEST', message, details)

/** 422 with a map of field name -> problem. */
export const validationError = (
  fields: Record<string, string>,
  message = 'Some fields are missing or invalid.'
) => new ApiError(422, 'VALIDATION_ERROR', message, { fields })

export const unauthenticated = (message = 'You need to log in to do this.') =>
  new ApiError(401, 'UNAUTHENTICATED', message)

export const forbidden = (message = 'You do not have permission to do this.') =>
  new ApiError(403, 'FORBIDDEN', message)

export const notFound = (what = 'Resource') => new ApiError(404, 'NOT_FOUND', `${what} not found.`)

export const conflict = (message: string, details?: Record<string, unknown>) =>
  new ApiError(409, 'CONFLICT', message, details)

/** The resource exists but is not in a state that allows this action (e.g. wrong status). */
export const invalidState = (message: string, details?: Record<string, unknown>) =>
  new ApiError(409, 'INVALID_STATE', message, details)

export const serviceUnavailable = (message: string) =>
  new ApiError(503, 'SERVICE_UNAVAILABLE', message)
