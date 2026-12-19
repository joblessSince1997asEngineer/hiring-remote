import crypto from 'crypto'

/**
 * Minimal HS256 JSON Web Token implementation (RFC 7519) using Node's crypto,
 * so the mobile API needs no new npm dependency.
 *
 * Only HS256 is accepted: the header's `alg` must be exactly "HS256"
 * (protects against "alg: none" and algorithm-confusion attacks), the
 * signature is compared in constant time, and `exp` is mandatory.
 */

export type JwtPayload = Record<string, unknown> & { exp: number; iat?: number }

export type JwtVerifyResult =
  | { ok: true; payload: JwtPayload }
  | { ok: false; reason: 'malformed' | 'bad_signature' | 'expired' }

const HEADER = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')

function hmac(key: Buffer, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest()
}

export function signJwt(payload: JwtPayload, key: Buffer): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const data = `${HEADER}.${body}`
  return `${data}.${hmac(key, data).toString('base64url')}`
}

function parseSegment(segment: string): unknown {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'))
  } catch {
    return null
  }
}

export function verifyJwt(
  token: string,
  key: Buffer,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): JwtVerifyResult {
  if (typeof token !== 'string' || token.length > 4096) return { ok: false, reason: 'malformed' }

  const parts = token.split('.')
  if (parts.length !== 3 || parts.some(p => p.length === 0)) return { ok: false, reason: 'malformed' }
  const [headerSeg, bodySeg, sigSeg] = parts

  const header = parseSegment(headerSeg) as { alg?: unknown } | null
  if (!header || header.alg !== 'HS256') return { ok: false, reason: 'malformed' }

  const expected = hmac(key, `${headerSeg}.${bodySeg}`)
  const given = Buffer.from(sigSeg, 'base64url')
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    return { ok: false, reason: 'bad_signature' }
  }

  const payload = parseSegment(bodySeg) as JwtPayload | null
  if (!payload || typeof payload !== 'object' || typeof payload.exp !== 'number') {
    return { ok: false, reason: 'malformed' }
  }
  if (payload.exp <= nowSeconds) return { ok: false, reason: 'expired' }

  return { ok: true, payload }
}
