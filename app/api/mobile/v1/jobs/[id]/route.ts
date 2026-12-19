import { ok, optionalAuthRoute } from '@/lib/mobile-api/http'
import { jobDetailDto } from '@/lib/mobile-api/serializers'
import { candidateJobFlags, isDeadlinePassed, loadVisibleJob } from '@/lib/mobile-api/services/jobs'

/**
 * GET /api/mobile/v1/jobs/{id}
 * Public job details. canApply tells the app whether to show "Apply for this role".
 */
export const GET = optionalAuthRoute<{ id: string }>(async ({ params, user }) => {
  const job = await loadVisibleJob(user, params.id)
  const flags = await candidateJobFlags(user, [job.id])
  const hasApplied = flags.applied.has(job.id)
  const open = job.status === 'published' && !isDeadlinePassed(job)

  return ok({
    ...jobDetailDto(job),
    isOpen: open,
    ...(user?.isCandidate
      ? {
          isSaved: flags.saved.has(job.id),
          hasApplied,
          applicationId: flags.applied.get(job.id) ?? null,
          canApply: open && !hasApplied,
        }
      : { canApply: open && !user }),
  })
})
