import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { ApiError } from '@/lib/mobile-api/errors'
import { captureInvoicePayPalOrder } from '@/lib/mobile-api/services/invoices'
import { paypalResultPage } from '@/lib/mobile-api/paypal-pages'

/**
 * GET /api/mobile/v1/paypal/return?token=<orderId>&PayerID=...
 * PayPal sends the payer's browser here after they approve. The payment is
 * captured right away (so it completes even if the app was closed), then a
 * small page tells the user to go back to the app.
 * This is a browser page, not a JSON endpoint.
 */
export async function GET(req: NextRequest) {
  const orderId = req.nextUrl.searchParams.get('token') || ''
  if (!/^[A-Z0-9-]{5,64}$/i.test(orderId)) return paypalResultPage('error', orderId, null)

  const invoice = await prisma.invoice.findFirst({
    where: { stripeSessionId: orderId },
    include: { application: { include: { job: true } } },
  })
  if (!invoice) return paypalResultPage('error', orderId, null)

  try {
    await captureInvoicePayPalOrder(invoice, orderId)
    return paypalResultPage('paid', orderId, invoice.id)
  } catch (err) {
    if (!(err instanceof ApiError)) console.error('[mobile-api] PayPal return capture failed:', err)
    return paypalResultPage('error', orderId, invoice.id)
  }
}
