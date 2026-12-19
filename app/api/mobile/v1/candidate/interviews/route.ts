import { prisma } from '@/lib/prisma'
import { authRoute, CANDIDATE, ok, pageMeta, query, queryEnum, readPagination } from '@/lib/mobile-api/http'
import { INTERVIEW_STATUSES } from '@/lib/mobile-api/constants'
import { interviewDto } from '@/lib/mobile-api/serializers'

/**
 * GET /api/mobile/v1/candidate/interviews?status=scheduled&upcoming=true
 * Your interviews, newest first (upcoming=true: future scheduled ones, soonest first).
 */
export const GET = authRoute(CANDIDATE, async ({ req, user }) => {
  const { page, pageSize, skip, take } = readPagination(req)
  const status = queryEnum(req, 'status', INTERVIEW_STATUSES)
  const upcoming = query(req).get('upcoming') === 'true'
  const where = {
    candidateId: user.id,
    ...(upcoming ? { status: 'scheduled', scheduledDate: { gt: new Date() } } : status ? { status } : {}),
  }
  const [rows, total] = await Promise.all([
    prisma.interview.findMany({
      where,
      include: { job: true },
      orderBy: upcoming ? { scheduledDate: 'asc' } : { createdAt: 'desc' },
      skip,
      take,
    }),
    prisma.interview.count({ where }),
  ])
  return ok(rows.map(i => interviewDto(i, { audience: 'candidate' })), { meta: pageMeta(page, pageSize, total) })
})
