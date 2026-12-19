import type { NextRequest } from 'next/server'
import { paypalResultPage } from '@/lib/mobile-api/paypal-pages'

/** GET /api/mobile/v1/paypal/cancel?token=<orderId> — the payer cancelled on PayPal. Browser page. */
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token') || ''
  return paypalResultPage('cancelled', /^[A-Z0-9-]{5,64}$/i.test(token) ? token : '', null)
}
