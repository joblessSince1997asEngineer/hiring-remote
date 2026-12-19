import { ADMIN, authRoute, ok, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { prisma } from '@/lib/prisma'
import { invoiceDto } from '@/lib/mobile-api/serializers'
import { loadApplicationForStaff } from '@/lib/mobile-api/services/scope'
import { approveHire, serializeStaffApplication } from '@/lib/mobile-api/services/applications'

/**
 * POST /api/mobile/v1/admin/applications/{id}/approve-hire
 * body: { "planType": "percentage" | "flat", "baseAmount": 1500 }
 * Issues invoice INV-YYYY-NNNN to the company (due in 15 days). An active
 * subscription discount is applied automatically. The application becomes "awaiting_payment".
 */
export const POST = authRoute<{ id: string }>(ADMIN, async ({ req, params, user }) => {
  const app = await loadApplicationForStaff(user, params.id)
  const f = new Fields(await readJson(req))
  const planType = f.oneOf('planType', ['percentage', 'flat'] as const, { label: 'Plan' }) ?? (app.hirePlan === 'flat' ? 'flat' : 'percentage')
  const baseAmount = f.int('baseAmount', { required: true, min: 1, max: 10_000_000, label: 'Base amount' })
  f.assert()
  const invoice = await approveHire(app, { planType, baseAmount: baseAmount! })
  const [fresh, full] = await Promise.all([
    loadApplicationForStaff(user, app.id),
    prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id }, include: { application: { include: { job: true } } } }),
  ])
  return ok({ application: await serializeStaffApplication(fresh, 'admin'), invoice: invoiceDto(full) }, { status: 201 })
})
