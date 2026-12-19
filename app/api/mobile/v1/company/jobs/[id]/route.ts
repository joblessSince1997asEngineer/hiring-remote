import { prisma } from '@/lib/prisma'
import { authRoute, COMPANY, ok } from '@/lib/mobile-api/http'
import { jobDetailDto } from '@/lib/mobile-api/serializers'
import { loadJobForStaff } from '@/lib/mobile-api/services/scope'

/** GET /api/mobile/v1/company/jobs/{id} — one of your jobs, with application counts by status. */
export const GET = authRoute<{ id: string }>(COMPANY, async ({ params, user }) => {
  const job = await loadJobForStaff(user, params.id)
  const [counts, screeningQuestions] = await Promise.all([
    prisma.application.groupBy({ by: ['status'], where: { jobId: job.id }, _count: { _all: true } }),
    prisma.screeningQuestion.count({ where: { jobId: job.id } }),
  ])
  return ok({
    ...jobDetailDto(job),
    applicationCount: counts.reduce((n, c) => n + c._count._all, 0),
    applicationsByStatus: Object.fromEntries(counts.map(c => [c.status, c._count._all])),
    screeningQuestionCount: screeningQuestions,
  })
})
