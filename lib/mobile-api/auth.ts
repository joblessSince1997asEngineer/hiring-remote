import { prisma } from '@/lib/prisma'
import { ApiError, unauthenticated } from './errors'
import { issueTokens, sessionVersion, verifyToken, type IssuedTokens } from './tokens'
import { ADMIN_ROLES, ROLES, type Role, type StoredRole } from './constants'

/** The signed-in user, resolved fresh from the database on every request. */
export type AuthUser = {
  id: string
  email: string
  role: Role
  createdAt: Date
  isAdmin: boolean
  isSuperAdmin: boolean
  isRecruiter: boolean
  isCandidate: boolean
  /** Admins always; companies only when an admin turned on "allow scheduling" for them. */
  canScheduleInterviews: boolean
}

/**
 * The `Roles` table is the source of truth for permissions (same as the website).
 * A user without a Roles row is treated as a candidate.
 */
export function normalizeRole(raw: string | null | undefined): StoredRole {
  if (raw === 'suspended') return 'suspended'
  if (raw && (ROLES as readonly string[]).includes(raw)) return raw as Role
  return 'candidate'
}

/**
 * Accounts removed through account deletion keep an anonymised row with the
 * role "deleted" (the same convention as the website's pending account-deletion
 * feature). They can never sign in or use a token again.
 */
export function isDeletedAccount(userRole: string | null | undefined, rolesRole: string | null | undefined): boolean {
  return userRole === 'deleted' || rolesRole === 'deleted'
}

export function accountSuspendedError() {
  return new ApiError(
    403,
    'ACCOUNT_SUSPENDED',
    'This account has been suspended. Please contact hr@remotehirring.com.'
  )
}

export function buildAuthUser(
  user: { id: string; email: string; createdAt: Date },
  role: Role,
  allowRecruiterSchedule: boolean
): AuthUser {
  const isAdmin = ADMIN_ROLES.includes(role)
  return {
    id: user.id,
    email: user.email,
    role,
    createdAt: user.createdAt,
    isAdmin,
    isSuperAdmin: role === 'super_admin',
    isRecruiter: role === 'recruiter',
    isCandidate: role === 'candidate',
    canScheduleInterviews: isAdmin || (role === 'recruiter' && allowRecruiterSchedule),
  }
}

/** Reads `Authorization: Bearer <token>`; null when the header is absent. */
export function readBearerToken(req: Request): string | null {
  const header = req.headers.get('authorization')
  if (!header) return null
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header.trim())
  if (!match) {
    throw new ApiError(401, 'INVALID_TOKEN', 'The Authorization header must look like "Bearer <accessToken>".')
  }
  return match[1]
}

/**
 * Loads the user and role for a verified token. Rejects tokens issued before a
 * password change (session version mismatch), deleted accounts and suspended accounts.
 * Also returns the stored password hash, which is needed to issue new tokens.
 */
async function loadAccount(
  userId: string,
  tokenSessionVersion: string
): Promise<{ user: AuthUser; passwordHash: string }> {
  const [user, roleRow] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, password: true, createdAt: true, role: true },
    }),
    prisma.roles.findUnique({ where: { user_id: userId } }),
  ])

  if (!user || isDeletedAccount(user.role, roleRow?.role)) {
    throw new ApiError(401, 'INVALID_TOKEN', 'This account no longer exists.')
  }

  if (sessionVersion(user) !== tokenSessionVersion) {
    throw new ApiError(
      401,
      'INVALID_TOKEN',
      'Your password was changed, so this session has ended. Please log in again.'
    )
  }

  const role = normalizeRole(roleRow?.role)
  if (role === 'suspended') throw accountSuspendedError()

  return {
    user: buildAuthUser(user, role, roleRow?.allowRecruiterSchedule ?? false),
    passwordHash: user.password,
  }
}

export async function resolveUser(userId: string, tokenSessionVersion: string): Promise<AuthUser> {
  return (await loadAccount(userId, tokenSessionVersion)).user
}

/** POST /auth/refresh: a valid refresh token for an active account gives a new token pair. */
export async function refreshSession(refreshToken: string): Promise<{ user: AuthUser; tokens: IssuedTokens }> {
  const claims = verifyToken(refreshToken, 'refresh')
  const { user, passwordHash } = await loadAccount(claims.sub, claims.sv)
  return { user, tokens: issueTokens({ id: user.id, password: passwordHash }) }
}

/** Verifies the access token on a request and returns the signed-in user. */
export async function authenticate(req: Request): Promise<AuthUser> {
  const token = readBearerToken(req)
  if (!token) {
    throw unauthenticated('Missing access token. Send the header "Authorization: Bearer <accessToken>".')
  }
  const claims = verifyToken(token, 'access')
  return resolveUser(claims.sub, claims.sv)
}
