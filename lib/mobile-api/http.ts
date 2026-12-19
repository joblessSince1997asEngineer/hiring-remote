import { NextResponse, type NextRequest } from 'next/server'
import * as Sentry from '@sentry/nextjs'
import { getClientIp, rateLimit } from '@/lib/rate-limit'
import { ApiError, badRequest, forbidden } from './errors'
import { authenticate, type AuthUser } from './auth'
import type { Role } from './constants'

/**
 * Response envelope used by every mobile endpoint:
 *   success: { "data": ..., "meta"?: { ...pagination } }
 *   failure: { "error": { "code", "message", "details"? } }
 */

const BASE_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store',
  'X-API-Version': '1',
}

export type PageMeta = { page: number; pageSize: number; total: number; totalPages: number }

export function ok(
  data: unknown,
  opts: { status?: number; meta?: Record<string, unknown>; headers?: Record<string, string> } = {}
): NextResponse {
  const body = opts.meta ? { data, meta: opts.meta } : { data }
  return NextResponse.json(body, { status: opts.status ?? 200, headers: { ...BASE_HEADERS, ...opts.headers } })
}

export const created = (data: unknown) => ok(data, { status: 201 })

function isPrismaKnownError(err: unknown): err is { code: string; meta?: unknown } {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { name?: string }).name === 'PrismaClientKnownRequestError' &&
    typeof (err as { code?: unknown }).code === 'string'
  )
}

export function errorResponse(err: unknown): NextResponse {
  let apiErr: ApiError

  if (err instanceof ApiError) {
    apiErr = err
  } else if (isPrismaKnownError(err) && err.code === 'P2025') {
    apiErr = new ApiError(404, 'NOT_FOUND', 'Resource not found.')
  } else if (isPrismaKnownError(err) && err.code === 'P2002') {
    apiErr = new ApiError(409, 'CONFLICT', 'This record already exists.')
  } else {
    console.error('[mobile-api] unexpected error:', err)
    try {
      Sentry.captureException(err)
    } catch {
      // never let error reporting break the response
    }
    apiErr = new ApiError(500, 'INTERNAL_ERROR', 'Something went wrong on our side. Please try again.')
  }

  const body: { error: { code: string; message: string; details?: Record<string, unknown> } } = {
    error: { code: apiErr.code, message: apiErr.message },
  }
  if (apiErr.details) body.error.details = apiErr.details

  return NextResponse.json(body, {
    status: apiErr.status,
    headers: { ...BASE_HEADERS, ...apiErr.headers },
  })
}

// ── Route wrappers ──────────────────────────────────────────────────────────

type RouteParams = Record<string, string>
type NextRouteContext<P> = { params: Promise<P> }

export type PublicContext<P> = { req: NextRequest; params: P; ip: string }
export type OptionalAuthContext<P> = PublicContext<P> & { user: AuthUser | null }
export type AuthContext<P> = PublicContext<P> & { user: AuthUser }

async function readParams<P>(ctx: NextRouteContext<P> | undefined): Promise<P> {
  return (ctx && ctx.params ? await ctx.params : {}) as P
}

/** No authentication. The Authorization header is ignored (so a stale token never breaks login/sign-up). */
export function publicRoute<P extends RouteParams = RouteParams>(
  fn: (c: PublicContext<P>) => Promise<Response>
) {
  return async (req: NextRequest, ctx: NextRouteContext<P>): Promise<Response> => {
    try {
      return await fn({ req, params: await readParams(ctx), ip: getClientIp(req) })
    } catch (err) {
      return errorResponse(err)
    }
  }
}

/**
 * Works signed in or signed out. If an Authorization header is sent it must be
 * valid (an expired token returns 401 TOKEN_EXPIRED so the app can refresh).
 */
export function optionalAuthRoute<P extends RouteParams = RouteParams>(
  fn: (c: OptionalAuthContext<P>) => Promise<Response>
) {
  return async (req: NextRequest, ctx: NextRouteContext<P>): Promise<Response> => {
    try {
      const user = req.headers.get('authorization') ? await authenticate(req) : null
      return await fn({ req, params: await readParams(ctx), ip: getClientIp(req), user })
    } catch (err) {
      return errorResponse(err)
    }
  }
}

/** Requires a valid access token and (unless 'any') one of the given roles. */
export function authRoute<P extends RouteParams = RouteParams>(
  roles: readonly Role[] | 'any',
  fn: (c: AuthContext<P>) => Promise<Response>
) {
  return async (req: NextRequest, ctx: NextRouteContext<P>): Promise<Response> => {
    try {
      const user = await authenticate(req)
      if (roles !== 'any' && !roles.includes(user.role)) {
        throw forbidden(`This endpoint is only available to: ${roles.join(', ')}.`)
      }
      return await fn({ req, params: await readParams(ctx), ip: getClientIp(req), user })
    } catch (err) {
      return errorResponse(err)
    }
  }
}

export const CANDIDATE: readonly Role[] = ['candidate']
export const COMPANY: readonly Role[] = ['recruiter']
export const ADMIN: readonly Role[] = ['admin', 'super_admin']
export const SUPER_ADMIN: readonly Role[] = ['super_admin']
/** Companies and admins: everyone who works on the hiring side. */
export const STAFF: readonly Role[] = ['recruiter', 'admin', 'super_admin']

export const MINUTE_MS = 60 * 1000
export const HOUR_MS = 60 * MINUTE_MS

// ── Request helpers ─────────────────────────────────────────────────────────

const MAX_JSON_BYTES = 1_000_000

/** Parses a JSON object body. An empty body is treated as {}. */
export async function readJson(req: Request): Promise<Record<string, unknown>> {
  let text: string
  try {
    text = await req.text()
  } catch {
    throw badRequest('Could not read the request body.')
  }
  if (text.length > MAX_JSON_BYTES) {
    throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.')
  }
  if (!text.trim()) return {}

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw badRequest('Request body must be valid JSON.')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw badRequest('Request body must be a JSON object.')
  }
  return parsed as Record<string, unknown>
}

/** Parses multipart/form-data (file uploads). */
export async function readFormData(req: Request): Promise<FormData> {
  const ct = req.headers.get('content-type') || ''
  if (!ct.toLowerCase().includes('multipart/form-data')) {
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send the file as multipart/form-data with the field name "file".')
  }
  try {
    return await req.formData()
  } catch {
    throw badRequest('Could not read the uploaded form data.')
  }
}

export function query(req: NextRequest): URLSearchParams {
  return req.nextUrl.searchParams
}

/** page (1-based) and pageSize (default 20, max 100) from the query string. */
export function readPagination(req: NextRequest, defaultSize = 20, maxSize = 100) {
  const q = query(req)
  const pageRaw = Number.parseInt(q.get('page') || '1', 10)
  const sizeRaw = Number.parseInt(q.get('pageSize') || String(defaultSize), 10)
  const page = Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1
  const pageSize = Number.isFinite(sizeRaw) && sizeRaw > 0 ? Math.min(sizeRaw, maxSize) : defaultSize
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize }
}

export function pageMeta(page: number, pageSize: number, total: number): PageMeta {
  return { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) }
}

/** Reads an optional enum query parameter; unknown values are a 422. */
export function queryEnum<T extends string>(
  req: NextRequest,
  name: string,
  allowed: readonly T[]
): T | undefined {
  const value = query(req).get(name)
  if (value === null || value === '') return undefined
  if (!(allowed as readonly string[]).includes(value)) {
    throw new ApiError(422, 'VALIDATION_ERROR', `Invalid "${name}" filter.`, {
      fields: { [name]: `Must be one of: ${allowed.join(', ')}` },
    })
  }
  return value as T
}

/**
 * Postgres-backed rate limit (the website's limiter and RateLimit table).
 * Throws 429 RATE_LIMITED with a Retry-After header when exceeded.
 * `message` is the first sentence; "Please try again in N min." is appended.
 */
export async function enforceLimit(key: string, max: number, windowMs: number, message = 'Too many requests.') {
  const result = await rateLimit(key, max, windowMs)
  if (!result.ok) {
    const minutes = Math.max(1, Math.ceil(result.retryAfterSeconds / 60))
    throw new ApiError(
      429,
      'RATE_LIMITED',
      `${message} Please try again in ${minutes} min.`,
      { retryAfterSeconds: result.retryAfterSeconds },
      { 'Retry-After': String(result.retryAfterSeconds) }
    )
  }
}
