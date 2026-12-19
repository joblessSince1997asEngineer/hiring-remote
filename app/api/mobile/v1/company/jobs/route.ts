import { prisma } from '@/lib/prisma'
import { authRoute, COMPANY, ok, pageMeta, readPagination } from '@/lib/mobile-api/http'
import { jobSummaryDto } from '@/lib/mobile-api/serializers'

/** GET /api/mobile/v1/company/jobs — your jobs (any status), newest first, with application counts. */
export const GET = authRoute(COMPANY, async ({ req, user }) => {
  const { page, pageSize, skip, take } = readPagination(req)
  const where = { recruiterId: user.id }
  const [jobs, total] = await Promise.all([
    prisma.job.findMany({ where, orderBy: { postedAt: 'desc' }, skip, take }),
    prisma.job.count({ where }),
  ])
  const counts = await prisma.application.groupBy({
    by: ['jobId', 'status'],
    where: { jobId: { in: jobs.map(j => j.id) } },
    _count: { _all: true },
  })
  return ok(
    jobs.map(job => {
      const mine = counts.filter(c => c.jobId === job.id)
      return {
        ...jobSummaryDto(job),
        applicationCount: mine.reduce((n, c) => n + c._count._all, 0),
        applicationsByStatus: Object.fromEntries(mine.map(c => [c.status, c._count._all])),
      }
    }),
    { meta: pageMeta(page, pageSize, total) }
  )
})
