import { prisma } from '@/lib/prisma'
import { ok, optionalAuthRoute, pageMeta, readPagination } from '@/lib/mobile-api/http'
import { jobSummaryDto } from '@/lib/mobile-api/serializers'
import { candidateJobFlags, readJobFilters, readJobSort } from '@/lib/mobile-api/services/jobs'

/**
 * GET /api/mobile/v1/jobs
 *   ?q=react            title, company or exact skill
 *   &region=USA         exact location (website "Region" dropdown: Worldwide, USA, UK, EMEA, APAC)
 *   &location=berlin    free-text location match
 *   &type=Full-time,Contract
 *   &category=Engineering &seniority=senior &remoteType=remote
 *   &sort=newest|salary-desc|salary-asc
 *   &page=1&pageSize=20
 * Public. Only published jobs. With a candidate token each job also has isSaved / hasApplied.
 */
export const GET = optionalAuthRoute(async ({ req, user }) => {
  const { page, pageSize, skip, take } = readPagination(req)
  const where = { AND: [{ status: 'published' }, readJobFilters(req)] }

  const [jobs, total] = await Promise.all([
    prisma.job.findMany({ where, orderBy: readJobSort(req), skip, take }),
    prisma.job.count({ where }),
  ])
  const flags = await candidateJobFlags(user, jobs.map(j => j.id))

  return ok(
    jobs.map(job => ({
      ...jobSummaryDto(job),
      ...(user?.isCandidate
        ? { isSaved: flags.saved.has(job.id), hasApplied: flags.applied.has(job.id), applicationId: flags.applied.get(job.id) ?? null }
        : {}),
    })),
    { meta: pageMeta(page, pageSize, total) }
  )
})
