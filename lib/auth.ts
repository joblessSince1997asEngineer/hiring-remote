import { cookies } from 'next/headers'
import { verifySession } from './session'
import { prisma } from './prisma'

/**
 * Reads the signed session cookie and returns an existing user's verified ID.
 * Returns null if the cookie is missing, tampered with, or belongs to a deleted account.
 * Use this everywhere instead of reading the raw cookie.
 */
export async function getUserId(): Promise<string | null> {
  const cookieStore = await cookies()
  const token = cookieStore.get('userId')?.value
  const userId = verifySession(token)
  if (!userId) return null

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true },
  })

  if (!user || user.role === 'deleted') return null

  return user.id
}