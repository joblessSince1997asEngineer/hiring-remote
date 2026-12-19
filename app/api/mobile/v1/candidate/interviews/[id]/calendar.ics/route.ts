import { prisma } from '@/lib/prisma'
import { notFound } from '@/lib/mobile-api/errors'
import { authRoute, CANDIDATE } from '@/lib/mobile-api/http'
import { isValidId } from '@/lib/mobile-api/validate'
import { interviewIcs } from '@/lib/mobile-api/ics'

/** GET /api/mobile/v1/candidate/interviews/{id}/calendar.ics — "Add to calendar" file (text/calendar). */
export const GET = authRoute<{ id: string }>(CANDIDATE, async ({ params, user }) => {
  if (!isValidId(params.id)) throw notFound('Interview')
  const interview = await prisma.interview.findUnique({ where: { id: params.id }, include: { job: true } })
  if (!interview || interview.candidateId !== user.id) throw notFound('Interview')
  return interviewIcs(interview, interview.candidateNotes)
})
