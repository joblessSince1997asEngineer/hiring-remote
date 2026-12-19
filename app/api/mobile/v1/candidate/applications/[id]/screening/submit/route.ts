import { authRoute, CANDIDATE, ok, readJson } from '@/lib/mobile-api/http'
import { loadApplicationForCandidate } from '@/lib/mobile-api/services/scope'
import { candidateScreeningView, readScreeningAnswers, submitScreening } from '@/lib/mobile-api/services/screening'
import { prisma } from '@/lib/prisma'

/**
 * POST /api/mobile/v1/candidate/applications/{id}/screening/submit
 * body: { "responses": [ { "questionId": "...", "path": "<path from upload-url>",
 *                          "durationSeconds": 42, "tabSwitches": 0 }, ... ] }
 * One response per question. Every video must already be uploaded.
 * tabSwitches = how many times the app went to the background while recording.
 */
export const POST = authRoute<{ id: string }>(CANDIDATE, async ({ req, params, user }) => {
  const app = await loadApplicationForCandidate(user, params.id)
  const body = await readJson(req)
  await submitScreening(app, readScreeningAnswers(body.responses))
  const fresh = await prisma.application.findUniqueOrThrow({ where: { id: app.id }, include: { job: true } })
  return ok(await candidateScreeningView(fresh))
})
