import { authRoute, CANDIDATE, created, enforceLimit, HOUR_MS, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { prisma } from '@/lib/prisma'
import { candidateApplicationDto } from '@/lib/mobile-api/serializers'
import { applyToJob, loadVisibleJob, readApplicationAnswers } from '@/lib/mobile-api/services/jobs'

/**
 * POST /api/mobile/v1/jobs/{id}/apply   (candidates)
 * body: {
 *   "answers": { "fullName": "...", "email": "...", "phone": "...", ..., "declarationConfirm": true },
 *   "coverLetter": "optional",
 *   "attachCv": true          // attach the CV saved on the profile (default true)
 * }
 * Upload or replace the CV first with POST /candidate/cv.
 */
export const POST = authRoute<{ id: string }>(CANDIDATE, async ({ req, params, user }) => {
  await enforceLimit(`mobile-apply:${user.id}`, 10, HOUR_MS, 'Too many applications.')

  const job = await loadVisibleJob(user, params.id)
  const body = await readJson(req)
  const answers = readApplicationAnswers(body.answers)
  const f = new Fields(body)
  const coverLetter = f.string('coverLetter', { max: 10000, multiline: true, label: 'Cover letter' }) ?? null
  const attachCv = f.boolean('attachCv') ?? true
  f.assert()

  const application = await applyToJob(user, job, { answers, coverLetter, attachCv })
  const full = await prisma.application.findUniqueOrThrow({ where: { id: application.id }, include: { job: true } })
  return created(candidateApplicationDto(full, null))
})
