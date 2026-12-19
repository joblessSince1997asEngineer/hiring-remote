import { prisma } from '@/lib/prisma'
import { authRoute, CANDIDATE, ok, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { profileDto } from '@/lib/mobile-api/serializers'
import { isValidTimeZone } from '@/lib/mobile-api/services/interviews'

/** GET /api/mobile/v1/candidate/profile — all fields are null until filled in. */
export const GET = authRoute(CANDIDATE, async ({ user }) => {
  const profile = await prisma.candidateProfile.findUnique({ where: { userId: user.id } })
  return ok(profileDto(user.id, profile))
})

/**
 * PATCH /api/mobile/v1/candidate/profile
 * Send only the fields to change; send null or "" to clear one.
 * The CV and the photo have their own endpoints (/candidate/cv, /candidate/avatar).
 */
async function update({ req, user }: { req: Request; user: { id: string } }) {
  const f = new Fields(await readJson(req))
  const data = {
    fullName: f.string('fullName', { max: 120, label: 'Full name' }),
    primarySkill: f.string('primarySkill', { max: 100, label: 'Primary skill' }),
    yearsExp: f.int('yearsExp', { min: 0, max: 60, label: 'Years of experience' }),
    expectedSalary: f.int('expectedSalary', { min: 0, max: 100_000_000, label: 'Expected salary' }),
    timezone: f.string('timezone', { max: 64, label: 'Time zone' }),
    phone: f.string('phone', { max: 40, label: 'Phone' }),
    city: f.string('city', { max: 120, label: 'City' }),
    country: f.string('country', { max: 120, label: 'Country' }),
    linkedinUrl: f.url('linkedinUrl', { label: 'LinkedIn URL' }),
    portfolioUrl: f.url('portfolioUrl', { label: 'Portfolio URL' }),
    bio: f.string('bio', { max: 2000, multiline: true, label: 'Bio' }),
  }
  if (data.timezone && !isValidTimeZone(data.timezone)) f.fail('timezone', 'Use an IANA time zone such as "Asia/Karachi".')
  f.assert()

  // undefined = not sent (unchanged); null = clear
  const changes = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined))
  const profile = await prisma.candidateProfile.upsert({
    where: { userId: user.id },
    create: { userId: user.id, ...changes },
    update: changes,
  })
  return ok(profileDto(user.id, profile))
}

export const PATCH = authRoute(CANDIDATE, update)
export const PUT = authRoute(CANDIDATE, update)
