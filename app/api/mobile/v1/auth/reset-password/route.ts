import { prisma } from '@/lib/prisma'
import { validationError } from '@/lib/mobile-api/errors'
import { enforceLimit, MINUTE_MS, ok, publicRoute, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { emailKey, hashPassword, readPassword } from '@/lib/mobile-api/passwords'
import { activeAccount, findUserByEmail, session } from '@/lib/mobile-api/accounts'

const badCode = () =>
  validationError({ code: 'This code is invalid or has expired. Request a new one.' }, 'This code is invalid or has expired.')

/**
 * POST /api/mobile/v1/auth/reset-password
 * body: { "email": "...", "code": "123456", "newPassword": "..." }
 * Sets the new password, deletes every reset code of the account, ends all
 * existing app sessions, and signs the user in (returns user + tokens).
 */
export const POST = publicRoute(async ({ req, ip }) => {
  await enforceLimit(`mobile-reset:${ip}`, 10, 15 * MINUTE_MS, 'Too many attempts.')

  const body = await readJson(req)
  const f = new Fields(body)
  const email = f.email('email', { required: true, label: 'Email' })
  const code = f.string('code', { required: true, max: 12, label: 'Code' })
  const newPassword = readPassword(body, f, 'newPassword', 'new', 'New password')
  if (code && !/^\d{6}$/.test(code)) f.fail('code', 'The code is the 6-digit number from the email.')
  f.assert()

  // Per-account limit so the 6-digit code cannot be guessed from many networks.
  await enforceLimit(`mobile-reset-account:${emailKey(email!)}`, 5, 15 * MINUTE_MS, 'Too many attempts for this email.')

  const user = await findUserByEmail(email!)
  if (!user) throw badCode()

  const token = await prisma.passwordResetToken.findFirst({
    where: { userId: user.id, token: code!, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
  })
  if (!token) throw badCode()

  // Deleted or suspended accounts cannot be signed in, so they are refused before anything changes.
  const authUser = await activeAccount(user)

  const passwordHash = await hashPassword(newPassword!)
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { password: passwordHash } }),
    prisma.passwordResetToken.deleteMany({ where: { userId: user.id } }),
  ])

  return ok(session(authUser, passwordHash))
})
