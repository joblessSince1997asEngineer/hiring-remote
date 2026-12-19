import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { ADMIN, authRoute, ok, pageMeta, query, readPagination } from '@/lib/mobile-api/http'
import { iso, profileDto } from '@/lib/mobile-api/serializers'
import { nonCandidateIds } from '@/lib/mobile-api/services/admin'

/**
 * GET /api/mobile/v1/admin/candidates?q=&maxSalary=&hasCv=true&page=&pageSize=
 * Candidate accounts with their profile. q matches name, primary skill or email;
 * maxSalary keeps candidates whose expected salary is at most that amount.
 */
export const GET = authRoute(ADMIN, async ({ req }) => {
  const { page, pageSize, skip, take } = readPagination(req)
  const qs = query(req)
  const q = (qs.get('q') || '').trim().slice(0, 100)
  const maxSalary = Number.parseInt(qs.get('maxSalary') || '', 10)
  const hasCv = qs.get('hasCv') === 'true'

  const profileFilter: Prisma.CandidateProfileWhereInput = {
    ...(Number.isFinite(maxSalary) ? { expectedSalary: { lte: maxSalary } } : {}),
    ...(hasCv ? { cvUrl: { not: null } } : {}),
  }
  const where: Prisma.UserWhereInput = {
    id: { notIn: await nonCandidateIds() },
    role: { not: 'deleted' },
    ...(Object.keys(profileFilter).length ? { candidateProfile: { is: profileFilter } } : {}),
    ...(q
      ? {
          OR: [
            { email: { contains: q, mode: 'insensitive' } },
            { candidateProfile: { is: { fullName: { contains: q, mode: 'insensitive' } } } },
            { candidateProfile: { is: { primarySkill: { contains: q, mode: 'insensitive' } } } },
          ],
        }
      : {}),
  }
  const [users, total] = await Promise.all([
    prisma.user.findMany({ where, orderBy: { createdAt: 'desc' }, include: { candidateProfile: true }, skip, take }),
    prisma.user.count({ where }),
  ])
  const appCounts = await prisma.application.groupBy({
    by: ['userId'],
    where: { userId: { in: users.map(u => u.id) } },
    _count: { _all: true },
  })
  return ok(
    users.map(u => ({
      id: u.id,
      email: u.email,
      name: u.candidateProfile?.fullName || u.email.split('@')[0],
      joinedAt: iso(u.createdAt),
      applicationCount: appCounts.find(c => c.userId === u.id)?._count._all ?? 0,
      profile: profileDto(u.id, u.candidateProfile),
    })),
    { meta: pageMeta(page, pageSize, total) }
  )
})
