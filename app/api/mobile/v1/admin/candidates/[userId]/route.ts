import { prisma } from '@/lib/prisma'
import { notFound } from '@/lib/mobile-api/errors'
import { ADMIN, authRoute, ok } from '@/lib/mobile-api/http'
import { isValidId } from '@/lib/mobile-api/validate'
import { isDeletedAccount, normalizeRole } from '@/lib/mobile-api/auth'
import { iso, profileDto } from '@/lib/mobile-api/serializers'
import { serializeStaffApplications } from '@/lib/mobile-api/services/applications'
import { serializeStaffInterviews } from '@/lib/mobile-api/services/interviews'

/** GET /api/mobile/v1/admin/candidates/{userId} — profile, applications and interviews. */
export const GET = authRoute<{ userId: string }>(ADMIN, async ({ params, user }) => {
  if (!isValidId(params.userId)) throw notFound('Candidate')
  const [account, roleRow] = await Promise.all([
    prisma.user.findUnique({ where: { id: params.userId }, include: { candidateProfile: true } }),
    prisma.roles.findUnique({ where: { user_id: params.userId } }),
  ])
  if (!account || isDeletedAccount(account.role, roleRow?.role) || normalizeRole(roleRow?.role) !== 'candidate') {
    throw notFound('Candidate')
  }
  const [apps, interviews] = await Promise.all([
    prisma.application.findMany({ where: { userId: account.id }, orderBy: { appliedAt: 'desc' }, include: { job: true } }),
    prisma.interview.findMany({ where: { candidateId: account.id }, orderBy: { createdAt: 'desc' }, include: { job: true } }),
  ])
  return ok({
    id: account.id,
    email: account.email,
    name: account.candidateProfile?.fullName || account.email.split('@')[0],
    joinedAt: iso(account.createdAt),
    profile: profileDto(account.id, account.candidateProfile),
    applications: await serializeStaffApplications(apps, 'admin'),
    interviews: await serializeStaffInterviews(interviews, user, 'admin'),
  })
})
