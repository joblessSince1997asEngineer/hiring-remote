import { authRoute, COMPANY, ok, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { loadApplicationForStaff } from '@/lib/mobile-api/services/scope'
import { requestHire, serializeStaffApplication } from '@/lib/mobile-api/services/applications'

/**
 * POST /api/mobile/v1/company/applications/{id}/request-hire
 * body: { "planType": "percentage" | "flat", "notes": "optional message to admin" }
 * Allowed after the interview is completed. An admin then approves (an invoice
 * is issued) or declines.
 */
export const POST = authRoute<{ id: string }>(COMPANY, async ({ req, params, user }) => {
  const app = await loadApplicationForStaff(user, params.id)
  const f = new Fields(await readJson(req))
  const planType = f.oneOf('planType', ['percentage', 'flat'] as const, { required: true, label: 'Plan' })
  const notes = f.string('notes', { max: 2000, multiline: true, label: 'Message to admin' })
  f.assert()
  await requestHire(app, { planType: planType!, notes: notes ?? null })
  const fresh = await loadApplicationForStaff(user, app.id)
  return ok(await serializeStaffApplication(fresh, 'company'))
})
