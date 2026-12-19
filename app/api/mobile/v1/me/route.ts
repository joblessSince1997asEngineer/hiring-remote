import { prisma } from '@/lib/prisma'
import { validationError } from '@/lib/mobile-api/errors'
import { authRoute, enforceLimit, MINUTE_MS, ok, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { checkPassword, readPassword } from '@/lib/mobile-api/passwords'
import { authUserDto, profileDto, subscriptionDto } from '@/lib/mobile-api/serializers'
import { deleteAccount } from '@/lib/mobile-api/services/account'

/**
 * GET /api/mobile/v1/me
 * The signed-in user plus what the app needs on its first screen:
 * candidate profile (candidates), subscription (companies) and unread notifications.
 */
export const GET = authRoute('any', async ({ user }) => {
  const [unreadNotifications, profile, subscription] = await Promise.all([
    prisma.notification.count({ where: { userId: user.id, read: false } }),
    user.isCandidate ? prisma.candidateProfile.findUnique({ where: { userId: user.id } }) : Promise.resolve(null),
    user.isRecruiter ? prisma.subscription.findUnique({ where: { userId: user.id } }) : Promise.resolve(null),
  ])

  return ok({
    user: authUserDto(user),
    profile: user.isCandidate ? profileDto(user.id, profile) : null,
    subscription: user.isRecruiter ? subscriptionDto(subscription) : null,
    unreadNotifications,
  })
})

/**
 * DELETE /api/mobile/v1/me   body: { "password": "..." }
 * Permanently deletes (anonymises) the account. Cannot be undone.
 * Afterwards every token of the account stops working.
 */
export const DELETE = authRoute('any', async ({ req, user }) => {
  await enforceLimit(`mobile-reauth:${user.id}`, 10, 15 * MINUTE_MS, 'Too many password attempts.')

  const body = await readJson(req)
  const f = new Fields(body)
  const password = readPassword(body, f, 'password', 'existing')
  f.assert()

  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { password: true } })
  const { valid } = await checkPassword(password!, row?.password)
  if (!valid) throw validationError({ password: 'Your password is incorrect.' }, 'Your password is incorrect.')

  await deleteAccount(user)
  return ok({ deleted: true })
})
