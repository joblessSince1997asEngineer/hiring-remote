import { prisma } from '@/lib/prisma'
import { sendEmail } from '@/lib/email-send'
import { capturePayPalOrder } from '@/lib/paypal'
import { createOrderWithReturn, type PayPalOrder } from '../paypal'
import { ApiError, invalidState, serviceUnavailable } from '../errors'
import { HR_EMAIL, PAYMENT_METHODS, siteUrl } from '../constants'
import { notifyAdmins, notifyUsers } from '../notify'
import type { InvoiceWithApp } from './scope'

/** Payment details shown on the website's invoice page (from the same environment variables). */
export function paymentInstructions(amount: number) {
  const paypalUser = process.env.NEXT_PUBLIC_PAYPAL_ME_USERNAME || 'remotehirring'
  const bank = {
    bankName: process.env.NEXT_PUBLIC_PAYMENT_BANK_NAME || null,
    accountName: process.env.NEXT_PUBLIC_PAYMENT_BANK_ACCOUNT_NAME || null,
    accountNumber: process.env.NEXT_PUBLIC_PAYMENT_BANK_ACCOUNT_NUMBER || null,
    sortCode: process.env.NEXT_PUBLIC_PAYMENT_BANK_SORT_CODE || null,
  }
  return {
    paypalMe: {
      username: paypalUser,
      url: `https://paypal.me/${encodeURIComponent(paypalUser)}/${amount}`,
    },
    bankTransfer: bank.bankName || bank.accountNumber ? bank : null,
    paypalCheckoutAvailable: !!(process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET),
    supportEmail: process.env.NEXT_PUBLIC_PAYMENT_SUPPORT_EMAIL || HR_EMAIL,
  }
}

export type PaymentMethod = (typeof PAYMENT_METHODS)[number]['value']

/**
 * Admin: record a manual payment (website: /api/invoice/mark-paid).
 * Unlike the website, this also moves the application to "hired" — exactly
 * what the PayPal checkout does — so manual and PayPal payments end the same way.
 */
export async function markInvoicePaid(
  invoice: InvoiceWithApp,
  input: { paymentMethod: PaymentMethod; paymentReference: string | null }
) {
  if (invoice.status === 'paid') throw invalidState('This invoice is already paid.')

  const [updated] = await prisma.$transaction([
    prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        status: 'paid',
        paidAt: new Date(),
        terminatedAt: null,
        paymentMethod: input.paymentMethod,
        paymentReference: input.paymentReference,
      },
      include: { application: { include: { job: true } } },
    }),
    prisma.application.update({ where: { id: invoice.applicationId }, data: { status: 'hired' } }),
  ])

  await notifyUsers([invoice.clientId], {
    type: 'invoice_paid',
    title: 'Payment received',
    message: `${invoice.invoiceNumber} has been marked as paid. Thank you!`,
    link: `/invoice?id=${invoice.id}`,
  })

  const client = await prisma.user.findUnique({ where: { id: invoice.clientId }, select: { email: true } })
  if (client?.email) {
    await sendEmail({
      to: client.email,
      subject: `Payment received — ${invoice.invoiceNumber}`,
      title: 'Payment Received',
      greeting: 'Hi,',
      body: `
            <p>We've received your payment. Your invoice has been marked as paid.</p>
            <p>Thank you for using Remote Hirring.</p>
          `,
      infoRows: [
        { label: 'Invoice #', value: invoice.invoiceNumber },
        { label: 'Amount', value: `$${invoice.amount.toLocaleString('en-US')}`, highlight: true },
        { label: 'Method', value: input.paymentMethod.replace('_', ' ') },
        { label: 'Reference', value: input.paymentReference || '—' },
      ],
    })
  }
  return updated
}

/** Company: "I've sent the payment" (website: /api/invoice/notify-payment-sent). */
export async function reportPaymentSent(
  invoice: InvoiceWithApp,
  input: { paymentMethod: PaymentMethod | null; paymentReference: string | null }
) {
  if (invoice.status !== 'pending') throw invalidState('Only a pending invoice can be reported as paid.')

  const updated = await prisma.invoice.update({
    where: { id: invoice.id },
    data: {
      paymentNotifiedAt: new Date(),
      ...(input.paymentMethod ? { paymentMethod: input.paymentMethod } : {}),
      ...(input.paymentReference ? { paymentReference: input.paymentReference } : {}),
    },
    include: { application: { include: { job: true } } },
  })

  const jobTitle = invoice.application?.job?.title || 'a hire'
  const ref = input.paymentReference ? ` Reference: ${input.paymentReference}.` : ''
  await notifyAdmins(
    {
      type: 'payment_sent',
      title: 'Client reports payment sent',
      message: `${invoice.invoiceNumber} ($${invoice.amount.toLocaleString('en-US')}) for "${jobTitle}" — client says payment was sent. Verify in your account.${ref}`,
      link: '/dashboard/invoices?status=pending',
    },
    { roles: ['admin'] }
  )
  return updated
}

function assertPayPalConfigured() {
  if (!process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID || !process.env.PAYPAL_CLIENT_SECRET) {
    throw serviceUnavailable('PayPal checkout is not configured. Use the PayPal.me or bank transfer details instead.')
  }
}

/**
 * Company: start a PayPal checkout for an invoice (website: /api/paypal/create-order).
 * PayPal sends the payer back to the site's public address (NEXT_PUBLIC_APP_URL,
 * the same base the website uses for links in emails).
 */
export async function createInvoicePayPalOrder(invoice: InvoiceWithApp) {
  if (invoice.status === 'paid') throw invalidState('This invoice is already paid.')
  if (invoice.status === 'cancelled') throw invalidState('This invoice was cancelled.')
  assertPayPalConfigured()

  const currency = (invoice.currency || 'USD').toUpperCase()
  const origin = siteUrl().replace(/\/+$/, '')
  let order: PayPalOrder
  try {
    order = await createOrderWithReturn({
      amount: invoice.amount,
      invoiceId: invoice.id,
      currency,
      returnUrl: `${origin}/api/mobile/v1/paypal/return`,
      cancelUrl: `${origin}/api/mobile/v1/paypal/cancel`,
    })
  } catch (err) {
    console.error('[mobile-api] PayPal create order failed:', err)
    throw new ApiError(502, 'PAYMENT_FAILED', 'Could not start the PayPal payment. Please try again.')
  }

  // The website stores the PayPal order id in this (legacy-named) column too.
  await prisma.invoice.update({ where: { id: invoice.id }, data: { stripeSessionId: order.id } })

  const approve = order.links?.find(l => l.rel === 'approve' || l.rel === 'payer-action')
  return {
    orderId: order.id,
    status: order.status,
    approveUrl: approve?.href ?? null,
    amount: invoice.amount,
    currency,
  }
}

type PayPalCapture = {
  status?: string
  purchase_units?: {
    reference_id?: string
    payments?: { captures?: { id?: string; amount?: { value?: string; currency_code?: string } }[] }
  }[]
}

/** Company: capture an approved PayPal order and mark the hire as done (website: /api/paypal/capture-order). */
export async function captureInvoicePayPalOrder(invoice: InvoiceWithApp, orderId: string) {
  if (invoice.status === 'paid') return { alreadyPaid: true, invoiceId: invoice.id }
  if (invoice.status === 'cancelled') throw invalidState('This invoice was cancelled.')
  assertPayPalConfigured()

  // Only the order created for this invoice can pay it.
  if (!invoice.stripeSessionId || invoice.stripeSessionId !== orderId) {
    throw invalidState('This PayPal order does not belong to this invoice. Create a new order and try again.')
  }

  let capture: PayPalCapture
  try {
    capture = (await capturePayPalOrder(orderId)) as PayPalCapture
  } catch (err) {
    // PayPal refuses a second capture of the same order. If another request (for
    // example the PayPal return page) captured it a moment ago, report that.
    for (const waitMs of [0, 1500]) {
      if (waitMs) await new Promise(resolve => setTimeout(resolve, waitMs))
      const fresh = await prisma.invoice.findUnique({ where: { id: invoice.id }, select: { status: true } })
      if (fresh?.status === 'paid') return { alreadyPaid: true, invoiceId: invoice.id }
    }
    console.error('[mobile-api] PayPal capture failed:', err)
    throw new ApiError(402, 'PAYMENT_FAILED', 'PayPal could not complete the payment. Please try again.')
  }

  if (capture?.status !== 'COMPLETED') {
    throw new ApiError(402, 'PAYMENT_FAILED', `Payment not completed (PayPal status: ${capture?.status ?? 'unknown'}).`)
  }
  const unit = capture.purchase_units?.[0]
  const captured = unit?.payments?.captures?.[0]
  const paidValue = captured?.amount?.value ? Number(captured.amount.value) : null
  if (
    (unit?.reference_id && unit.reference_id !== invoice.id) ||
    (paidValue !== null && Math.abs(paidValue - invoice.amount) > 0.009)
  ) {
    console.error('[mobile-api] PayPal capture does not match invoice', { invoiceId: invoice.id, unit })
    throw new ApiError(402, 'PAYMENT_FAILED', 'The PayPal payment does not match this invoice. Contact support.')
  }

  await prisma.$transaction([
    prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        status: 'paid',
        paidAt: new Date(),
        paymentMethod: 'paypal',
        stripePaymentIntentId: captured?.id || null,
      },
    }),
    prisma.application.update({ where: { id: invoice.applicationId }, data: { status: 'hired' } }),
  ])

  const client = await prisma.user.findUnique({ where: { id: invoice.clientId }, select: { email: true } })
  const short = invoice.id.slice(-6)
  if (client?.email) {
    await sendEmail({
      to: client.email,
      subject: 'Payment confirmed — Remote Hirring',
      title: 'Payment Received',
      greeting: 'Hi,',
      body: `Thank you! We've received your payment. Your hire is now confirmed.`,
      infoRows: [
        { label: 'Invoice', value: `#${short}` },
        { label: 'Amount Paid', value: `$${invoice.amount.toLocaleString('en-US')}`, highlight: true },
        { label: 'Payment Date', value: new Date().toLocaleDateString('en-US') },
      ],
    })
  }
  await sendEmail({
    to: HR_EMAIL,
    subject: `Payment received — Invoice #${short}`,
    title: 'Payment Received',
    greeting: 'Hi team,',
    body: `A client has paid their invoice. The hire is now confirmed.`,
    infoRows: [
      { label: 'Invoice', value: `#${short}` },
      { label: 'Amount', value: `$${invoice.amount.toLocaleString('en-US')}`, highlight: true },
      { label: 'Client', value: client?.email || 'Unknown' },
    ],
  })
  await notifyAdmins({
    type: 'invoice_paid',
    title: 'Payment received',
    message: `Invoice #${short} paid — $${invoice.amount.toLocaleString('en-US')}`,
    link: '/dashboard/hire-approvals',
  })

  return { alreadyPaid: false, invoiceId: invoice.id }
}
