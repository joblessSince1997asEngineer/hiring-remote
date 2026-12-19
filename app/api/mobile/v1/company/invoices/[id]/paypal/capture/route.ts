import { authRoute, COMPANY, ok, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { prisma } from '@/lib/prisma'
import { loadInvoiceForStaff } from '@/lib/mobile-api/services/scope'
import { captureInvoicePayPalOrder } from '@/lib/mobile-api/services/invoices'
import { invoiceDto } from '@/lib/mobile-api/serializers'

/**
 * POST /api/mobile/v1/company/invoices/{id}/paypal/capture   body: { "orderId": "..." }
 * Completes the PayPal payment. On success the invoice is "paid" and the hire is confirmed.
 * Safe to call again: an already-paid invoice returns alreadyPaid: true.
 */
export const POST = authRoute<{ id: string }>(COMPANY, async ({ req, params, user }) => {
  const invoice = await loadInvoiceForStaff(user, params.id)
  const f = new Fields(await readJson(req))
  const orderId = f.string('orderId', { required: true, max: 64, label: 'orderId' })
  f.assert()
  const result = await captureInvoicePayPalOrder(invoice, orderId!)
  const fresh = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id }, include: { application: { include: { job: true } } } })
  return ok({ alreadyPaid: result.alreadyPaid, invoice: invoiceDto(fresh) })
})
