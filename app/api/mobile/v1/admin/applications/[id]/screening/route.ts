import { ADMIN, authRoute, ok } from '@/lib/mobile-api/http'
import { loadApplicationForStaff } from '@/lib/mobile-api/services/scope'
import { adminScreeningView } from '@/lib/mobile-api/services/screening'

/**
 * GET /api/mobile/v1/admin/applications/{id}/screening
 * Each question with the candidate's answer: duration, tab switches and a
 * playable video link (valid 1 hour).
 */
export const GET = authRoute<{ id: string }>(ADMIN, async ({ params, user }) => {
  const app = await loadApplicationForStaff(user, params.id)
  return ok(await adminScreeningView(app))
})
