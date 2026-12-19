import { authRoute, COMPANY, enforceLimit, HOUR_MS, ok } from '@/lib/mobile-api/http'
import { loadInvoiceForStaff } from '@/lib/mobile-api/services/scope'
import { createInvoicePayPalOrder } from '@/lib/mobile-api/services/invoices'

/**
 * POST /api/mobile/v1/company/invoices/{id}/paypal/order
 * Starts a PayPal checkout for the invoice. Open `approveUrl` in an in-app
 * browser. After the payer approves, PayPal sends the browser to
 * /api/mobile/v1/paypal/return, which completes the payment and (if
 * MOBILE_APP_PAYPAL_RETURN_URL is set) sends the user back to the app.
 * Then refresh the invoice, or call .../paypal/capture with the orderId (safe to repeat).
 */
export const POST = authRoute<{ id: string }>(COMPANY, async ({ params, user }) => {
  await enforceLimit(`mobile-paypal-order:${user.id}`, 20, HOUR_MS, 'Too many payment attempts.')
  const invoice = await loadInvoiceForStaff(user, params.id)
  return ok(await createInvoicePayPalOrder(invoice), { status: 201 })
})
