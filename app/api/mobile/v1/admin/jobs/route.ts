import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { ADMIN, authRoute, created, ok, pageMeta, query, readJson, readPagination } from '@/lib/mobile-api/http'
import { jobDetailDto, jobSummaryDto } from '@/lib/mobile-api/serializers'
import { readJobFilters, readJobSort } from '@/lib/mobile-api/services/jobs'
import { jobCreateData, readJobInput } from '@/lib/mobile-api/services/admin'
import { isValidId } from '@/lib/mobile-api/validate'

/**
 * GET /api/mobile/v1/admin/jobs?status=&ownerId=&q=&...&page=&pageSize=
 * Every job (any status). Same filters as GET /jobs, plus status and ownerId.
 */
export const GET = authRoute(ADMIN, async ({ req }) => {
  const { page, pageSize, skip, take } = readPagination(req)
  const q = query(req)
  const status = q.get('status')
  const ownerId = q.get('ownerId')
  const where: Prisma.JobWhereInput = {
    AND: [
      readJobFilters(req),
      status ? { status } : {},
      ownerId && isValidId(ownerId) ? { recruiterId: ownerId } : {},
    ],
  }
  const [jobs, total] = await Promise.all([
    prisma.job.findMany({ where, orderBy: readJobSort(req), skip, take }),
    prisma.job.count({ where }),
  ])
  const [counts, owners] = await Promise.all([
    prisma.application.groupBy({ by: ['jobId'], where: { jobId: { in: jobs.map(j => j.id) } }, _count: { _all: true } }),
    prisma.user.findMany({ where: { id: { in: [...new Set(jobs.map(j => j.recruiterId))] } }, select: { id: true, email: true } }),
  ])
  return ok(
    jobs.map(job => ({
      ...jobSummaryDto(job),
      owner: { id: job.recruiterId, email: owners.find(o => o.id === job.recruiterId)?.email ?? null },
      applicationCount: counts.find(c => c.jobId === job.id)?._count._all ?? 0,
    })),
    { meta: pageMeta(page, pageSize, total) }
  )
})

/**
 * POST /api/mobile/v1/admin/jobs — "Post a Job". The job is published at once.
 * body: { ownerId, title, company, category?, seniority, type, remoteType, location,
 *         currency?, salaryPeriod?, salaryMin, salaryMax, description,
 *         responsibilities?, requirements?, niceToHave?, skills?, applicationDeadline? }
 */
export const POST = authRoute(ADMIN, async ({ req }) => {
  const input = await readJobInput(await readJson(req), 'create')
  const job = await prisma.job.create({ data: jobCreateData(input) })
  return created(jobDetailDto(job))
})
