import { prisma } from '@/lib/prisma'
import { authRoute, CANDIDATE, ok, pageMeta, readPagination } from '@/lib/mobile-api/http'
import { iso, jobSummaryDto } from '@/lib/mobile-api/serializers'
import { candidateJobFlags } from '@/lib/mobile-api/services/jobs'

/** GET /api/mobile/v1/candidate/saved-jobs — bookmarked jobs, most recently saved first. */
export const GET = authRoute(CANDIDATE, async ({ req, user }) => {
  const { page, pageSize, skip, take } = readPagination(req)
  const [rows, total] = await Promise.all([
    prisma.savedJob.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, include: { job: true }, skip, take }),
    prisma.savedJob.count({ where: { userId: user.id } }),
  ])
  const flags = await candidateJobFlags(user, rows.map(r => r.jobId))
  return ok(
    rows.map(r => ({
      ...jobSummaryDto(r.job),
      isSaved: true,
      hasApplied: flags.applied.has(r.jobId),
      applicationId: flags.applied.get(r.jobId) ?? null,
      savedAt: iso(r.createdAt),
    })),
    { meta: pageMeta(page, pageSize, total) }
  )
})
