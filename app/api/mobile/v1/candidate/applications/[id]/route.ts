import { authRoute, CANDIDATE, ok } from '@/lib/mobile-api/http'
import { candidateApplicationDto } from '@/lib/mobile-api/serializers'
import { latestInterviewsByApplication, loadApplicationForCandidate } from '@/lib/mobile-api/services/scope'
import { freshCvUrl } from '@/lib/mobile-api/storage'

/** GET /api/mobile/v1/candidate/applications/{id} — one of your applications, with a fresh CV link. */
export const GET = authRoute<{ id: string }>(CANDIDATE, async ({ params, user }) => {
  const app = await loadApplicationForCandidate(user, params.id)
  const interview = (await latestInterviewsByApplication([app.id])).get(app.id)
  let cv: { url: string; expiresIn: number | null } | null = null
  try {
    cv = await freshCvUrl(app.cv_url)
  } catch {
    cv = null // storage hiccup: the rest of the application is still useful
  }
  return ok({ ...candidateApplicationDto(app, interview), cvUrl: cv?.url ?? null })
})
