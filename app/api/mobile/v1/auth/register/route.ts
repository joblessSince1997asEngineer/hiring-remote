import { prisma } from '@/lib/prisma'
import { conflict } from '@/lib/mobile-api/errors'
import { created, enforceLimit, HOUR_MS, publicRoute, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { hashPassword, readPassword } from '@/lib/mobile-api/passwords'
import { FREE_EMAIL_DOMAINS } from '@/lib/mobile-api/constants'
import { findUserByEmail, session } from '@/lib/mobile-api/accounts'
import { buildAuthUser } from '@/lib/mobile-api/auth'

/**
 * POST /api/mobile/v1/auth/register
 * Creates a candidate or company (recruiter) account and signs it in.
 * Admin accounts cannot be created here (an admin promotes users instead).
 */
export const POST = publicRoute(async ({ req, ip }) => {
  await enforceLimit(`mobile-register:${ip}`, 10, HOUR_MS, 'Too many sign-ups from your network.')

  const body = await readJson(req)
  const f = new Fields(body)
  const email = f.email('email', { required: true, label: 'Email' })
  const password = readPassword(body, f, 'password', 'new')
  const role = f.oneOf('role', ['candidate', 'recruiter'] as const, { label: 'Role' }) ?? 'candidate'
  const fullName = f.string('fullName', { max: 120, label: 'Full name' })

  if (email && role === 'recruiter') {
    const domain = email.split('@')[1]?.toLowerCase()
    if (domain && (FREE_EMAIL_DOMAINS as readonly string[]).includes(domain)) {
      f.fail(
        'email',
        'Please use your work email. Personal email addresses (Gmail, Yahoo, etc.) are not accepted for company accounts.'
      )
    }
  }
  f.assert()

  const normalizedEmail = email!.toLowerCase()
  if (await findUserByEmail(normalizedEmail)) {
    throw conflict('An account with this email already exists. Log in instead.', {
      fields: { email: 'An account with this email already exists.' },
    })
  }

  const passwordHash = await hashPassword(password!)
  const user = await prisma.$transaction(async tx => {
    const u = await tx.user.create({ data: { email: normalizedEmail, password: passwordHash, role } })
    await tx.roles.create({ data: { user_id: u.id, role } })
    if (role === 'candidate' && fullName) {
      await tx.candidateProfile.create({ data: { userId: u.id, fullName } })
    }
    return u
  })

  return created(session(buildAuthUser(user, role, false), passwordHash))
})
