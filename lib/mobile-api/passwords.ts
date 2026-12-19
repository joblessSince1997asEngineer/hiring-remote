import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from './constants'
import type { Fields } from './validate'

/**
 * Password checks shared by login, re-authentication and account deletion.
 * Stored hashes are bcrypt (cost 10, same as the website). Very old accounts may
 * still hold the website's legacy base64 "hash"; those are accepted once and
 * upgraded to bcrypt, exactly like the website's login does.
 */

const BCRYPT_PREFIXES = ['$2a$', '$2b$', '$2y$']

export const isBcryptHash = (stored: string) => BCRYPT_PREFIXES.some(p => stored.startsWith(p))

export const hashPassword = (plain: string) => bcrypt.hash(plain, 10)

// Used when no account matches, so a wrong email takes as long as a wrong password.
let dummyHash: Promise<string> | null = null
const getDummyHash = () => (dummyHash ??= bcrypt.hash(crypto.randomUUID(), 10))

export async function checkPassword(
  plain: string,
  stored: string | null | undefined
): Promise<{ valid: boolean; needsUpgrade: boolean }> {
  if (!stored) {
    await bcrypt.compare(plain, await getDummyHash())
    return { valid: false, needsUpgrade: false }
  }
  if (isBcryptHash(stored)) {
    return { valid: await bcrypt.compare(plain, stored), needsUpgrade: false }
  }
  const legacy = Buffer.from(plain).toString('base64')
  const a = Buffer.from(legacy)
  const b = Buffer.from(stored)
  const valid = a.length === b.length && crypto.timingSafeEqual(a, b)
  return { valid, needsUpgrade: valid }
}

/**
 * Reads a password exactly as typed (never trimmed: spaces are part of a password).
 * `mode: 'new'` applies the sign-up rules; `mode: 'existing'` only requires a value,
 * because accounts created on the website may have longer passwords.
 */
export function readPassword(
  body: Record<string, unknown>,
  f: Fields,
  key: string,
  mode: 'new' | 'existing',
  label = 'Password'
): string | undefined {
  const raw = body[key]
  if (raw === undefined || raw === null || raw === '') {
    f.fail(key, `${label} is required.`)
    return undefined
  }
  if (typeof raw !== 'string') {
    f.fail(key, `${label} must be text.`)
    return undefined
  }
  if (mode === 'existing') {
    if (raw.length > 1024) {
      f.fail(key, `${label} is too long.`)
      return undefined
    }
    return raw
  }
  if (raw.length < PASSWORD_MIN_LENGTH) {
    f.fail(key, `${label} must be at least ${PASSWORD_MIN_LENGTH} characters.`)
    return undefined
  }
  if (Buffer.byteLength(raw, 'utf8') > PASSWORD_MAX_LENGTH) {
    f.fail(key, `${label} must be at most ${PASSWORD_MAX_LENGTH} characters.`)
    return undefined
  }
  if (raw.trim() === '') {
    f.fail(key, `${label} cannot be only spaces.`)
    return undefined
  }
  return raw
}

/** Stable, non-reversible key for per-account rate limits (the email never appears in the table). */
export function emailKey(email: string): string {
  return crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 32)
}
