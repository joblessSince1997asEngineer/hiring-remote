import crypto from 'crypto'
import { signJwt, verifyJwt } from './jwt'
import { ApiError, serviceUnavailable } from './errors'

/**
 * Token-based authentication for the mobile API.
 *
 * - Access token: short-lived JWT (default 15 min). Sent on every request as
 *   `Authorization: Bearer <accessToken>`.
 * - Refresh token: long-lived JWT (default 30 days). Only sent to
 *   POST /api/mobile/v1/auth/refresh to get a new pair.
 *
 * Tokens are stateless: nothing is stored in the database. Both tokens carry a
 * "session version" (`sv`) derived from the user's current password hash, so
 * changing or resetting the password immediately invalidates every token that
 * was issued before. Role changes and suspensions also apply immediately
 * because the role is read from the database on every request.
 *
 * Secret: MOBILE_API_JWT_SECRET (recommended, at least 32 characters). If it is
 * not set, a key is derived from the website's existing SESSION_SECRET, so the
 * API works without any new configuration. Access and refresh tokens use
 * different derived keys, so one can never be used as the other.
 */

export const TOKEN_ISSUER = 'remote-hirring'
export const TOKEN_AUDIENCE = 'remote-hirring-mobile'

const DEFAULT_ACCESS_TTL = 15 * 60 // 15 minutes
const DEFAULT_REFRESH_TTL = 30 * 24 * 60 * 60 // 30 days

function ttlFromEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]
  if (!raw) return fallback
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.min(max, Math.max(min, Math.floor(n)))
}

export const accessTokenTtl = () =>
  ttlFromEnv('MOBILE_API_ACCESS_TOKEN_TTL', DEFAULT_ACCESS_TTL, 60, 24 * 60 * 60)
export const refreshTokenTtl = () =>
  ttlFromEnv('MOBILE_API_REFRESH_TOKEN_TTL', DEFAULT_REFRESH_TTL, 60 * 60, 365 * 24 * 60 * 60)

function baseSecret(): string {
  const dedicated = process.env.MOBILE_API_JWT_SECRET
  if (dedicated) {
    if (dedicated.length < 32) {
      console.error('[mobile-api] MOBILE_API_JWT_SECRET must be at least 32 characters long')
      throw serviceUnavailable('Token authentication is misconfigured on the server.')
    }
    return dedicated
  }
  const session = process.env.SESSION_SECRET
  if (session) return session
  throw serviceUnavailable('Token authentication is not configured on the server.')
}

type KeyPurpose = 'access' | 'refresh' | 'session-version'

/** Domain-separated keys: never the raw secret, never the same key for two purposes. */
function deriveKey(purpose: KeyPurpose): Buffer {
  return crypto
    .createHmac('sha256', baseSecret())
    .update(`remote-hirring/mobile-api/v1/${purpose}`)
    .digest()
}

/** Changes whenever the stored password hash changes. */
export function sessionVersion(user: { id: string; password: string }): string {
  return crypto
    .createHmac('sha256', deriveKey('session-version'))
    .update(`${user.id}:${user.password}`)
    .digest('base64url')
    .slice(0, 22)
}

export type TokenType = 'access' | 'refresh'

export type TokenClaims = {
  iss: string
  aud: string
  sub: string
  typ: TokenType
  sv: string
  iat: number
  exp: number
  jti: string
}

export type IssuedTokens = {
  tokenType: 'Bearer'
  accessToken: string
  accessTokenExpiresAt: string
  expiresIn: number
  refreshToken: string
  refreshTokenExpiresAt: string
  refreshTokenExpiresIn: number
}

export function issueTokens(user: { id: string; password: string }): IssuedTokens {
  const now = Math.floor(Date.now() / 1000)
  const accessTtl = accessTokenTtl()
  const refreshTtl = refreshTokenTtl()
  const base = {
    iss: TOKEN_ISSUER,
    aud: TOKEN_AUDIENCE,
    sub: user.id,
    sv: sessionVersion(user),
    iat: now,
  }

  const accessToken = signJwt(
    { ...base, typ: 'access', exp: now + accessTtl, jti: crypto.randomUUID() },
    deriveKey('access')
  )
  const refreshToken = signJwt(
    { ...base, typ: 'refresh', exp: now + refreshTtl, jti: crypto.randomUUID() },
    deriveKey('refresh')
  )

  return {
    tokenType: 'Bearer',
    accessToken,
    accessTokenExpiresAt: new Date((now + accessTtl) * 1000).toISOString(),
    expiresIn: accessTtl,
    refreshToken,
    refreshTokenExpiresAt: new Date((now + refreshTtl) * 1000).toISOString(),
    refreshTokenExpiresIn: refreshTtl,
  }
}

/**
 * Verifies signature, expiry, issuer, audience and token type.
 * Access tokens: expired -> 401 TOKEN_EXPIRED (the app should refresh).
 * Refresh tokens: any problem -> 401 INVALID_TOKEN (the app should log the user out).
 */
export function verifyToken(token: string, typ: TokenType): TokenClaims {
  const result = verifyJwt(token, deriveKey(typ))

  if (!result.ok) {
    if (typ === 'access' && result.reason === 'expired') {
      throw new ApiError(
        401,
        'TOKEN_EXPIRED',
        'Access token has expired. Get a new one from POST /api/mobile/v1/auth/refresh.'
      )
    }
    throw new ApiError(
      401,
      'INVALID_TOKEN',
      typ === 'access'
        ? 'Access token is invalid.'
        : result.reason === 'expired'
          ? 'Your session has expired. Please log in again.'
          : 'Refresh token is invalid. Please log in again.'
    )
  }

  const p = result.payload
  if (
    p.typ !== typ ||
    p.iss !== TOKEN_ISSUER ||
    p.aud !== TOKEN_AUDIENCE ||
    typeof p.sub !== 'string' ||
    typeof p.sv !== 'string'
  ) {
    throw new ApiError(401, 'INVALID_TOKEN', typ === 'access' ? 'Access token is invalid.' : 'Refresh token is invalid. Please log in again.')
  }

  return p as unknown as TokenClaims
}
