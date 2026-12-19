import { prisma } from '@/lib/prisma'
import { validationError } from '@/lib/mobile-api/errors'
import { authRoute, enforceLimit, MINUTE_MS, ok, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { checkPassword, hashPassword, readPassword } from '@/lib/mobile-api/passwords'
import { session } from '@/lib/mobile-api/accounts'

/**
 * POST /api/mobile/v1/auth/change-password
 * body: { "currentPassword": "...", "newPassword": "..." }
 * Every token issued before the change stops working (other devices are signed
 * out). The response contains new tokens for this device; replace the stored ones.
 */
export const POST = authRoute('any', async ({ req, user }) => {
  await enforceLimit(`mobile-reauth:${user.id}`, 10, 15 * MINUTE_MS, 'Too many password attempts.')

  const body = await readJson(req)
  const f = new Fields(body)
  const currentPassword = readPassword(body, f, 'currentPassword', 'existing', 'Current password')
  const newPassword = readPassword(body, f, 'newPassword', 'new', 'New password')
  f.assert()

  if (currentPassword === newPassword) {
    throw validationError({ newPassword: 'The new password must be different from the current one.' })
  }

  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { password: true } })
  const { valid } = await checkPassword(currentPassword!, row?.password)
  if (!valid) {
    throw validationError({ currentPassword: 'Your current password is incorrect.' }, 'Your current password is incorrect.')
  }

  const passwordHash = await hashPassword(newPassword!)
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { password: passwordHash } }),
    // Any reset code requested earlier must not work after the password was changed.
    prisma.passwordResetToken.deleteMany({ where: { userId: user.id } }),
  ])

  return ok(session(user, passwordHash))
})
