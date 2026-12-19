import { ADMIN, authRoute, ok, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { loadApplicationForStaff } from '@/lib/mobile-api/services/scope'
import { declineHire, serializeStaffApplication } from '@/lib/mobile-api/services/applications'

/**
 * POST /api/mobile/v1/admin/applications/{id}/decline-hire   body: { "reason": "min 10 characters" }
 * The application goes back to "shortlisted"; the company is notified with the reason.
 */
export const POST = authRoute<{ id: string }>(ADMIN, async ({ req, params, user }) => {
  const app = await loadApplicationForStaff(user, params.id)
  const f = new Fields(await readJson(req))
  const reason = f.string('reason', { required: true, min: 10, max: 2000, multiline: true, label: 'Reason' })
  f.assert()
  await declineHire(app, reason!)
  return ok(await serializeStaffApplication(await loadApplicationForStaff(user, app.id), 'admin'))
})
