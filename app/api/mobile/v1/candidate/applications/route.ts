import { prisma } from '@/lib/prisma'
import { authRoute, CANDIDATE, ok, pageMeta, queryEnum, readPagination } from '@/lib/mobile-api/http'
import { APPLICATION_STATUSES } from '@/lib/mobile-api/constants'
import { candidateApplicationDto } from '@/lib/mobile-api/serializers'
import { latestInterviewsByApplication } from '@/lib/mobile-api/services/scope'

/** GET /api/mobile/v1/candidate/applications?status=pending&page=1&pageSize=20 — newest first. */
export const GET = authRoute(CANDIDATE, async ({ req, user }) => {
  const { page, pageSize, skip, take } = readPagination(req)
  const status = queryEnum(req, 'status', APPLICATION_STATUSES)
  const where = { userId: user.id, ...(status ? { status } : {}) }

  const [apps, total] = await Promise.all([
    prisma.application.findMany({ where, orderBy: { appliedAt: 'desc' }, include: { job: true }, skip, take }),
    prisma.application.count({ where }),
  ])
  const interviews = await latestInterviewsByApplication(apps.map(a => a.id))
  return ok(apps.map(a => candidateApplicationDto(a, interviews.get(a.id))), { meta: pageMeta(page, pageSize, total) })
})
