import { prisma } from '@/lib/prisma'
import { validationError } from '@/lib/mobile-api/errors'
import { authRoute, enforceLimit, MINUTE_MS, ok, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { checkPassword, hashPassword, readPassword } from '@/lib/mobile-api/passwords'
import { session } from '@/lib/mobile-api/accounts'

/**
 * POST /api/mobile/v1/auth/logout-all   body: { "password": "..." }
 * Signs the account out of the app on every device (for example after a lost
 * phone). The same password is stored again with a new salt, which changes the
 * session version inside every token. Returns fresh tokens for this device.
 * Website (browser) sessions are not affected.
 */
export const POST = authRoute('any', async ({ req, user }) => {
  await enforceLimit(`mobile-reauth:${user.id}`, 10, 15 * MINUTE_MS, 'Too many password attempts.')

  const body = await readJson(req)
  const f = new Fields(body)
  const password = readPassword(body, f, 'password', 'existing')
  f.assert()

  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { password: true } })
  const { valid } = await checkPassword(password!, row?.password)
  if (!valid) throw validationError({ password: 'Your password is incorrect.' }, 'Your password is incorrect.')

  const passwordHash = await hashPassword(password!)
  await prisma.user.update({ where: { id: user.id }, data: { password: passwordHash } })

  return ok(session(user, passwordHash))
})
