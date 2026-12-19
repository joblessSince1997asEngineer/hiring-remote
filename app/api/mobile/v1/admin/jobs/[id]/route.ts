import { prisma } from '@/lib/prisma'
import { ADMIN, authRoute, ok, readJson } from '@/lib/mobile-api/http'
import { jobDetailDto } from '@/lib/mobile-api/serializers'
import { loadJobForStaff } from '@/lib/mobile-api/services/scope'
import { jobUpdateData, readJobInput } from '@/lib/mobile-api/services/admin'

/** GET /api/mobile/v1/admin/jobs/{id} — with owner, application counts and screening question count. */
export const GET = authRoute<{ id: string }>(ADMIN, async ({ params, user }) => {
  const job = await loadJobForStaff(user, params.id)
  const [owner, counts, screeningQuestionCount] = await Promise.all([
    prisma.user.findUnique({ where: { id: job.recruiterId }, select: { id: true, email: true } }),
    prisma.application.groupBy({ by: ['status'], where: { jobId: job.id }, _count: { _all: true } }),
    prisma.screeningQuestion.count({ where: { jobId: job.id } }),
  ])
  return ok({
    ...jobDetailDto(job),
    owner: owner ?? { id: job.recruiterId, email: null },
    applicationCount: counts.reduce((n, c) => n + c._count._all, 0),
    applicationsByStatus: Object.fromEntries(counts.map(c => [c.status, c._count._all])),
    screeningQuestionCount,
  })
})

/**
 * PATCH /api/mobile/v1/admin/jobs/{id} — edit a job; send only the fields to change
 * (same names as POST, plus "status": "published" | "closed" to close or reopen it).
 */
export const PATCH = authRoute<{ id: string }>(ADMIN, async ({ req, params, user }) => {
  const job = await loadJobForStaff(user, params.id)
  const input = await readJobInput(await readJson(req), 'update')
  const updated = await prisma.job.update({ where: { id: job.id }, data: jobUpdateData(input) })
  return ok(jobDetailDto(updated))
})
