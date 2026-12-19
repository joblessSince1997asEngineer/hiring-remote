import { authRoute, CANDIDATE, ok } from '@/lib/mobile-api/http'
import { loadApplicationForCandidate } from '@/lib/mobile-api/services/scope'
import { candidateScreeningView } from '@/lib/mobile-api/services/screening'

/**
 * GET /api/mobile/v1/candidate/applications/{id}/screening
 * Status of the video screening and, while it is "pending", the questions to answer.
 */
export const GET = authRoute<{ id: string }>(CANDIDATE, async ({ params, user }) => {
  const app = await loadApplicationForCandidate(user, params.id)
  return ok(await candidateScreeningView(app))
})
