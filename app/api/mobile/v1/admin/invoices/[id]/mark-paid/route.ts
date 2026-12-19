import { ADMIN, authRoute, ok, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { PAYMENT_METHODS } from '@/lib/mobile-api/constants'
import { invoiceDto } from '@/lib/mobile-api/serializers'
import { loadInvoiceForStaff } from '@/lib/mobile-api/services/scope'
import { markInvoicePaid } from '@/lib/mobile-api/services/invoices'

/**
 * POST /api/mobile/v1/admin/invoices/{id}/mark-paid
 * body: { "paymentMethod": "paypal_me" | "bank_transfer" | "other", "paymentReference": "optional" }
 * Records a manual payment; the hire is confirmed (application -> "hired") and the company is told.
 */
export const POST = authRoute<{ id: string }>(ADMIN, async ({ req, params, user }) => {
  const invoice = await loadInvoiceForStaff(user, params.id)
  const f = new Fields(await readJson(req))
  const paymentMethod = f.oneOf('paymentMethod', PAYMENT_METHODS.map(m => m.value), { required: true, label: 'Payment method' })
  const paymentReference = f.string('paymentReference', { max: 200, label: 'Payment reference' })
  f.assert()
  const updated = await markInvoicePaid(invoice, { paymentMethod: paymentMethod!, paymentReference: paymentReference ?? null })
  return ok(invoiceDto(updated))
})
