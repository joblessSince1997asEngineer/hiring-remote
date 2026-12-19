import { prisma } from '@/lib/prisma'
import { notFound } from '@/lib/mobile-api/errors'
import { authRoute, CANDIDATE, ok } from '@/lib/mobile-api/http'
import { isValidId } from '@/lib/mobile-api/validate'
import { interviewDto, interviewerIds } from '@/lib/mobile-api/serializers'

/** GET /api/mobile/v1/candidate/interviews/{id} — details, with the emails of the interview panel. */
export const GET = authRoute<{ id: string }>(CANDIDATE, async ({ params, user }) => {
  if (!isValidId(params.id)) throw notFound('Interview')
  const interview = await prisma.interview.findUnique({ where: { id: params.id }, include: { job: true } })
  if (!interview || interview.candidateId !== user.id) throw notFound('Interview')

  const panelIds = interviewerIds(interview)
  const panel = panelIds.length
    ? await prisma.user.findMany({ where: { id: { in: panelIds } }, select: { id: true, email: true } })
    : []
  const emailBy = new Map(panel.map(p => [p.id, p.email]))

  return ok({
    ...interviewDto(interview, {
      audience: 'candidate',
      interviewers: panelIds.map(id => ({ id, email: emailBy.get(id) ?? null })),
    }),
    canAddToCalendar: interview.status === 'scheduled' && !!interview.scheduledDate,
  })
})
