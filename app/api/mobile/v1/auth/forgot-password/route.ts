import crypto from 'crypto'
import { prisma } from '@/lib/prisma'
import { sendEmail } from '@/lib/email-send'
import { enforceLimit, HOUR_MS, ok, publicRoute, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { emailKey } from '@/lib/mobile-api/passwords'
import { findUserByEmail } from '@/lib/mobile-api/accounts'
import { isDeletedAccount } from '@/lib/mobile-api/auth'

const CODE_TTL_MINUTES = 15
const GENERIC_MESSAGE = 'If an account exists for this email, a 6-digit reset code has been sent to it.'

/**
 * POST /api/mobile/v1/auth/forgot-password   body: { "email": "..." }
 * Emails a 6-digit code (valid 15 minutes) — the same code and email as the
 * website, so a code can be used in the app or on the website.
 * The response is the same whether or not the email has an account.
 */
export const POST = publicRoute(async ({ req, ip }) => {
  await enforceLimit(`mobile-forgot:${ip}`, 10, HOUR_MS, 'Too many reset requests from your network.')

  const body = await readJson(req)
  const f = new Fields(body)
  const email = f.email('email', { required: true, label: 'Email' })
  f.assert()

  await enforceLimit(`mobile-forgot-account:${emailKey(email!)}`, 3, HOUR_MS, 'Too many reset requests for this email.')

  const user = await findUserByEmail(email!)
  if (user && !isDeletedAccount(user.role, null)) {
    const code = String(crypto.randomInt(100000, 1000000))
    // Stored the way the website stores it, so the website's reset page accepts it too.
    await prisma.passwordResetToken.create({
      data: { userId: user.id, token: code, expiresAt: new Date(Date.now() + CODE_TTL_MINUTES * 60 * 1000) },
    })

    await sendEmail({
      to: user.email,
      subject: 'Your password reset code — Remote Hirring',
      title: 'Reset your password',
      greeting: 'Hi there,',
      body: `
      <p>We received a request to reset your password.</p>
      <p style="font-size:28px;font-weight:800;letter-spacing:8px;text-align:center;padding:16px;background-color:#f1f5f9;border-radius:12px;color:#0f172a;margin:24px 0;">
        ${code}
      </p>
      <p>Enter this code on the reset page. It expires in <strong>${CODE_TTL_MINUTES} minutes</strong>.</p>
      <p style="color:#64748b;font-size:13px;margin-top:24px;">
        If you didn't request this, you can safely ignore this email.
      </p>
    `,
      footer: 'For your security, never share this code with anyone.',
    })
  }

  return ok({ message: GENERIC_MESSAGE, codeLength: 6, expiresInMinutes: CODE_TTL_MINUTES })
})
