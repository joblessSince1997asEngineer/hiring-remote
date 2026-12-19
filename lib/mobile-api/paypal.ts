import { getPayPalAccessToken } from '@/lib/paypal'

/**
 * Order creation for the app. Same request as the website's createPayPalOrder
 * (lib/paypal.ts), plus return/cancel URLs: the website uses PayPal's popup
 * buttons, but an app opens PayPal in a browser and needs PayPal to send the
 * payer back somewhere when they approve or cancel.
 */

const paypalBase = () =>
  process.env.PAYPAL_ENV === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com'

export type PayPalOrder = { id: string; status: string; links?: { href: string; rel: string; method?: string }[] }

export async function createOrderWithReturn(input: {
  amount: number
  invoiceId: string
  currency: string
  returnUrl: string
  cancelUrl: string
}): Promise<PayPalOrder> {
  const token = await getPayPalAccessToken()
  const res = await fetch(`${paypalBase()}/v2/checkout/orders`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      intent: 'CAPTURE',
      purchase_units: [
        {
          reference_id: input.invoiceId,
          description: `Remote Hirring Invoice #${input.invoiceId.slice(-6)}`,
          amount: { currency_code: input.currency, value: input.amount.toFixed(2) },
        },
      ],
      application_context: {
        brand_name: 'Remote Hirring',
        user_action: 'PAY_NOW',
        shipping_preference: 'NO_SHIPPING',
        return_url: input.returnUrl,
        cancel_url: input.cancelUrl,
      },
    }),
  })
  if (!res.ok) throw new Error(`PayPal create order failed: ${res.status} ${await res.text()}`)
  return (await res.json()) as PayPalOrder
}
