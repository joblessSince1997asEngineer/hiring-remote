import type { User } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { ApiError } from './errors'
import { accountSuspendedError, buildAuthUser, isDeletedAccount, normalizeRole, type AuthUser } from './auth'
import { issueTokens, type IssuedTokens } from './tokens'
import { authUserDto } from './serializers'

/**
 * Finds an account by email. The website stores emails exactly as typed, so an
 * exact match wins; otherwise the match is case-insensitive (the oldest account
 * wins if two differ only by letter case).
 */
export async function findUserByEmail(email: string): Promise<User | null> {
  const exact = await prisma.user.findUnique({ where: { email } })
  if (exact) return exact
  return prisma.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' } },
    orderBy: { createdAt: 'asc' },
  })
}

export const invalidCredentials = () =>
  new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.')

/**
 * Loads the role of a user whose password was just verified and returns the
 * signed-in user. Deleted accounts look like wrong credentials; suspended
 * accounts get 403 ACCOUNT_SUSPENDED.
 */
export async function activeAccount(user: Pick<User, 'id' | 'email' | 'createdAt' | 'role'>): Promise<AuthUser> {
  const roleRow = await prisma.roles.findUnique({ where: { user_id: user.id } })
  if (isDeletedAccount(user.role, roleRow?.role)) throw invalidCredentials()
  const role = normalizeRole(roleRow?.role)
  if (role === 'suspended') throw accountSuspendedError()
  return buildAuthUser(user, role, roleRow?.allowRecruiterSchedule ?? false)
}

/** The body returned by sign-up, login, password reset and refresh. */
export function session(user: AuthUser, passwordHash: string): { user: ReturnType<typeof authUserDto>; tokens: IssuedTokens } {
  return { user: authUserDto(user), tokens: issueTokens({ id: user.id, password: passwordHash }) }
}
