import { prisma } from '@/lib/prisma'
import { sendEmail } from '@/lib/email-send'
import { created, enforceLimit, HOUR_MS, publicRoute, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { notifyAdmins } from '@/lib/mobile-api/notify'
import { escapeHtml, escapeMultiline } from '@/lib/mobile-api/html'
import { HR_EMAIL, siteUrl } from '@/lib/mobile-api/constants'

/**
 * POST /api/mobile/v1/contact
 * body: { firstName, lastName, email, company?, message }
 * Same as the website's contact form: saved for admins, bell notification, email to HR.
 */
export const POST = publicRoute(async ({ req, ip }) => {
  await enforceLimit(`mobile-contact:${ip}`, 5, HOUR_MS, 'Too many messages.')

  const f = new Fields(await readJson(req))
  const firstName = f.string('firstName', { required: true, max: 100, label: 'First name' })
  const lastName = f.string('lastName', { required: true, max: 100, label: 'Last name' })
  const email = f.email('email', { required: true, label: 'Email' })
  const company = f.string('company', { max: 200, label: 'Company' })
  const message = f.string('message', { required: true, max: 5000, multiline: true, label: 'Message' })
  f.assert()

  const saved = await prisma.contactMessage.create({
    data: { firstName: firstName!, lastName: lastName!, email: email!, company: company ?? null, message: message! },
  })

  await notifyAdmins({
    type: 'contact_message',
    title: 'New contact message',
    message: `${firstName} ${lastName}${company ? ` from ${company}` : ''} sent you a message.`,
    link: '/dashboard/contact-messages',
  })

  await sendEmail({
    to: HR_EMAIL,
    replyTo: email!,
    subject: `New Inquiry from ${firstName} ${lastName}${company ? ` at ${company}` : ''}`,
    title: 'New Contact Inquiry',
    greeting: 'Hi team,',
    body: 'A new message has been received through the contact form.',
    infoRows: [
      { label: 'From', value: escapeHtml(`${firstName} ${lastName}`), highlight: true },
      { label: 'Email', value: escapeHtml(email!) },
      ...(company ? [{ label: 'Company', value: escapeHtml(company) }] : []),
    ],
    footer: `<strong>Message:</strong><br />${escapeMultiline(message!)}`,
    buttonText: 'View in Dashboard',
    buttonUrl: `${siteUrl()}/dashboard/contact-messages`,
  })

  return created({ id: saved.id, message: "Thanks for reaching out. We'll get back to you soon." })
})
