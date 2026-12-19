import { escapeHtml } from './html'

type Result = 'paid' | 'cancelled' | 'error'

const TEXT: Record<Result, { title: string; body: string }> = {
  paid: { title: 'Payment complete', body: 'Thank you! Your payment was received. You can return to the app.' },
  cancelled: { title: 'Payment cancelled', body: 'No payment was taken. You can return to the app.' },
  error: {
    title: 'Payment not completed',
    body: 'We could not complete this payment. Return to the app to check the invoice or try again.',
  },
}

/**
 * Optional: MOBILE_APP_PAYPAL_RETURN_URL (e.g. "remotehirring://paypal") makes
 * the page send the user straight back to the app with
 * ?result=paid|cancelled|error&orderId=...&invoiceId=...
 * Only this configured address is used, so the page cannot redirect anywhere else.
 */
function appReturnUrl(result: Result, orderId: string, invoiceId: string | null): string | null {
  const base = process.env.MOBILE_APP_PAYPAL_RETURN_URL
  if (!base) return null
  try {
    const u = new URL(base)
    u.searchParams.set('result', result)
    if (orderId) u.searchParams.set('orderId', orderId)
    if (invoiceId) u.searchParams.set('invoiceId', invoiceId)
    return u.toString()
  } catch {
    return null
  }
}

export function paypalResultPage(result: Result, orderId: string, invoiceId: string | null): Response {
  const { title, body } = TEXT[result]
  const back = appReturnUrl(result, orderId, invoiceId)
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} — Remote Hirring</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#f8fafc;color:#0f172a;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:24px}
main{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:32px;max-width:420px;text-align:center}
h1{font-size:22px;margin:0 0 12px}p{color:#475569;line-height:1.5}a{display:inline-block;margin-top:16px;background:#0f172a;color:#fff;padding:12px 20px;border-radius:999px;text-decoration:none;font-weight:600}</style>
</head><body><main><h1>${title}</h1><p>${body}</p>${back ? `<a href="${escapeHtml(back)}">Return to the app</a>` : ''}</main>
${back ? `<script>setTimeout(function(){location.href=${JSON.stringify(back)}},600)</script>` : ''}
</body></html>`
  return new Response(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
  })
}
