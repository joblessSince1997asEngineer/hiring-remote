import { ADMIN, authRoute, ok } from '@/lib/mobile-api/http'
import { loadApplicationForStaff } from '@/lib/mobile-api/services/scope'
import { serializeStaffApplication } from '@/lib/mobile-api/services/applications'
import { inviteToScreening } from '@/lib/mobile-api/services/screening'

/**
 * POST /api/mobile/v1/admin/applications/{id}/screening/invite
 * Asks the candidate to record the job's screening videos (the job needs
 * questions first). Also used to re-invite after a rejected screening.
 */
export const POST = authRoute<{ id: string }>(ADMIN, async ({ params, user }) => {
  const app = await loadApplicationForStaff(user, params.id)
  const updated = await inviteToScreening(app)
  return ok(await serializeStaffApplication(updated, 'admin'))
})
