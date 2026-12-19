import { ADMIN, authRoute, ok, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { loadApplicationForStaff } from '@/lib/mobile-api/services/scope'
import { serializeStaffApplication } from '@/lib/mobile-api/services/applications'
import { reviewScreening } from '@/lib/mobile-api/services/screening'

/** POST /api/mobile/v1/admin/applications/{id}/screening/review   body: { "decision": "approved" | "rejected", "notes": "optional" } */
export const POST = authRoute<{ id: string }>(ADMIN, async ({ req, params, user }) => {
  const app = await loadApplicationForStaff(user, params.id)
  const f = new Fields(await readJson(req))
  const decision = f.oneOf('decision', ['approved', 'rejected'] as const, { required: true, label: 'Decision' })
  const notes = f.string('notes', { max: 2000, multiline: true, label: 'Notes' })
  f.assert()
  const updated = await reviewScreening(user, app, { decision: decision!, notes: notes ?? null })
  return ok(await serializeStaffApplication(updated, 'admin'))
})
