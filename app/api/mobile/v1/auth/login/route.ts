import { prisma } from '@/lib/prisma'
import { enforceLimit, MINUTE_MS, ok, publicRoute, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { checkPassword, emailKey, hashPassword, readPassword } from '@/lib/mobile-api/passwords'
import { activeAccount, findUserByEmail, invalidCredentials, session } from '@/lib/mobile-api/accounts'

/**
 * POST /api/mobile/v1/auth/login
 * Works for every role (candidate, company, admin, super admin) with the same
 * email and password as the website.
 */
export const POST = publicRoute(async ({ req, ip }) => {
  await enforceLimit(`mobile-login:${ip}`, 20, 15 * MINUTE_MS, 'Too many login attempts.')

  const body = await readJson(req)
  const f = new Fields(body)
  const email = f.email('email', { required: true, label: 'Email' })
  const password = readPassword(body, f, 'password', 'existing')
  f.assert()

  await enforceLimit(`mobile-login-account:${emailKey(email!)}`, 10, 15 * MINUTE_MS, 'Too many login attempts for this account.')

  const user = await findUserByEmail(email!)
  const { valid, needsUpgrade } = await checkPassword(password!, user?.password)
  if (!user || !valid) throw invalidCredentials()

  const authUser = await activeAccount(user)

  let passwordHash = user.password
  if (needsUpgrade) {
    // Same lazy migration as the website: legacy base64 -> bcrypt.
    passwordHash = await hashPassword(password!)
    await prisma.user.update({ where: { id: user.id }, data: { password: passwordHash } })
  }

  return ok(session(authUser, passwordHash))
})
