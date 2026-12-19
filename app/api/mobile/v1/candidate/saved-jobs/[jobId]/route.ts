import { prisma } from '@/lib/prisma'
import { notFound } from '@/lib/mobile-api/errors'
import { authRoute, CANDIDATE, ok } from '@/lib/mobile-api/http'
import { isValidId } from '@/lib/mobile-api/validate'

/** PUT /api/mobile/v1/candidate/saved-jobs/{jobId} — save (bookmark) a job. Safe to repeat. */
export const PUT = authRoute<{ jobId: string }>(CANDIDATE, async ({ params, user }) => {
  if (!isValidId(params.jobId)) throw notFound('Job')
  const job = await prisma.job.findUnique({ where: { id: params.jobId }, select: { id: true } })
  if (!job) throw notFound('Job')
  await prisma.savedJob.upsert({
    where: { userId_jobId: { userId: user.id, jobId: job.id } },
    create: { userId: user.id, jobId: job.id },
    update: {},
  })
  return ok({ jobId: job.id, isSaved: true })
})

/** DELETE /api/mobile/v1/candidate/saved-jobs/{jobId} — remove the bookmark. Safe to repeat. */
export const DELETE = authRoute<{ jobId: string }>(CANDIDATE, async ({ params, user }) => {
  if (!isValidId(params.jobId)) throw notFound('Job')
  await prisma.savedJob.deleteMany({ where: { userId: user.id, jobId: params.jobId } })
  return ok({ jobId: params.jobId, isSaved: false })
})
