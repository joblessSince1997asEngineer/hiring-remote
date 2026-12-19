import { authRoute, COMPANY, enforceLimit, HOUR_MS, ok, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { PAYMENT_METHODS } from '@/lib/mobile-api/constants'
import { loadInvoiceForStaff } from '@/lib/mobile-api/services/scope'
import { reportPaymentSent } from '@/lib/mobile-api/services/invoices'
import { invoiceDto } from '@/lib/mobile-api/serializers'

/**
 * POST /api/mobile/v1/company/invoices/{id}/payment-sent
 * body: { "paymentMethod": "paypal_me" | "bank_transfer" | "other", "paymentReference": "optional" }
 * "I've sent the payment" for PayPal.me / bank transfers. An admin checks and marks it paid.
 */
export const POST = authRoute<{ id: string }>(COMPANY, async ({ req, params, user }) => {
  await enforceLimit(`mobile-payment-sent:${user.id}`, 10, HOUR_MS, 'Too many requests.')
  const invoice = await loadInvoiceForStaff(user, params.id)
  const f = new Fields(await readJson(req))
  const paymentMethod = f.oneOf('paymentMethod', PAYMENT_METHODS.map(m => m.value), { label: 'Payment method' })
  const paymentReference = f.string('paymentReference', { max: 200, label: 'Payment reference' })
  f.assert()
  const updated = await reportPaymentSent(invoice, { paymentMethod: paymentMethod ?? null, paymentReference: paymentReference ?? null })
  return ok(invoiceDto(updated))
})
