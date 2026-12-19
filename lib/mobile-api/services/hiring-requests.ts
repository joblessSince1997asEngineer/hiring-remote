import type { Client_Requests } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { sendEmail } from '@/lib/email-send'
import { invalidState, notFound } from '../errors'
import type { AuthUser } from '../auth'
import { Fields, isValidId } from '../validate'
import {
  COMPANY_SIZES,
  CURRENCIES,
  HR_EMAIL,
  REMOTE_TYPES,
  SALARY_PERIODS,
  SENIORITY_LEVELS,
  URGENCY_OPTIONS,
  siteUrl,
} from '../constants'
import { notifyAdmins, notifyUsers } from '../notify'
import { escapeHtml } from '../html'

/** The checkbox text on the website's "Start Hiring" form. */
export const HIRING_REQUEST_DECLARATION =
  'I confirm this is a genuine hiring request and consent to Remote Hirring reviewing and posting this role on my behalf.'

const values = <T extends { value: string }>(list: readonly T[]) => list.map(x => x.value)

/**
 * Validates the "Start Hiring" form. Required fields match the website form
 * (company, size, your name, work email, role, seniority, work mode, location,
 * skills, budget min/max, working hours and the declaration).
 */
export function readHiringRequest(body: Record<string, unknown>) {
  const f = new Fields(body)
  const input = {
    companyName: f.string('companyName', { required: true, max: 200, label: 'Company name' }),
    companyWebsite: f.url('companyWebsite', { label: 'Company website' }),
    companySize: f.oneOf('companySize', values(COMPANY_SIZES), { required: true, label: 'Company size' }),
    contactName: f.string('contactName', { required: true, max: 120, label: 'Your name' }),
    contactEmail: f.email('contactEmail', { required: true, label: 'Work email' }),
    roleTitle: f.string('roleTitle', { required: true, max: 200, label: 'Role title' }),
    seniority: f.oneOf('seniority', values(SENIORITY_LEVELS), { required: true, label: 'Seniority level' }),
    remoteType: f.oneOf('remoteType', values(REMOTE_TYPES), { required: true, label: 'Work mode' }),
    location: f.string('location', { required: true, max: 200, label: 'Location' }),
    techStack: f.stringList('techStack', { required: true, maxItems: 30, maxItemLength: 60, label: 'Tech stack / skills' }),
    budgetMin: f.int('budgetMin', { required: true, min: 0, max: 100_000_000, label: 'Budget min' }),
    budgetMax: f.int('budgetMax', { required: true, min: 0, max: 100_000_000, label: 'Budget max' }),
    currency: f.oneOf('currency', values(CURRENCIES), { label: 'Currency' }) ?? 'USD',
    budgetPeriod: f.oneOf('budgetPeriod', values(SALARY_PERIODS), { label: 'Period' }) ?? 'month',
    urgency: f.oneOf('urgency', values(URGENCY_OPTIONS), { label: 'Urgency' }),
    workingHours: f.string('workingHours', { required: true, max: 200, label: 'Working hours' }),
    requirements: f.string('requirements', { max: 5000, multiline: true, label: 'Additional requirements' }),
  }
  if (f.boolean('declarationConfirm', { label: 'Declaration' }) !== true) {
    f.fail('declarationConfirm', 'Please confirm the declaration before submitting.')
  }
  if (input.budgetMin != null && input.budgetMax != null && input.budgetMin > input.budgetMax) {
    f.fail('budgetMax', 'Budget max must be greater than or equal to budget min.')
  }
  f.assert()
  return input as { [K in keyof typeof input]: NonNullable<(typeof input)[K]> | null } & {
    companyName: string
    contactEmail: string
    roleTitle: string
    techStack: string[]
  }
}

/** Website: POST /api/client-requests. */
export async function createHiringRequest(user: AuthUser | null, input: ReturnType<typeof readHiringRequest>) {
  // Linked to the account only for companies (so a candidate never ends up owning a job).
  const ownerId = user?.isRecruiter ? user.id : null

  const saved = await prisma.client_Requests.create({
    data: {
      company_name: input.companyName,
      contact_email: input.contactEmail,
      role_title: input.roleTitle,
      tech_stack: input.techStack,
      budget_min: input.budgetMin,
      budget_max: input.budgetMax,
      working_hours: input.workingHours,
      status: 'pending_review',
      contactName: input.contactName,
      companyWebsite: input.companyWebsite,
      companySize: input.companySize,
      seniority: input.seniority,
      remoteType: input.remoteType,
      location: input.location,
      currency: input.currency ?? 'USD',
      budgetPeriod: input.budgetPeriod ?? 'month',
      urgency: input.urgency,
      requirements: input.requirements,
      userId: ownerId,
    },
  })

  await notifyAdmins({
    type: 'client_request',
    title: 'New hiring request',
    message: `${input.companyName} requested a ${input.roleTitle} role.`,
    link: '/dashboard/client-requests',
  })
  if (ownerId) {
    await notifyUsers([ownerId], {
      type: 'request_submitted',
      title: 'Request submitted',
      message: `Your request for ${input.roleTitle} is under review. We'll be in touch shortly.`,
      link: '/dashboard/my-requests',
    })
  }

  const e = (s: string | null | undefined) => escapeHtml(s ?? '')
  const budgetLine =
    input.budgetMin != null && input.budgetMax != null
      ? `${input.currency} ${input.budgetMin.toLocaleString()}–${input.budgetMax.toLocaleString()} / ${input.budgetPeriod}`
      : 'Not specified'

  await sendEmail({
    to: HR_EMAIL,
    replyTo: input.contactEmail,
    subject: `New Hiring Request — ${input.roleTitle} at ${input.companyName}`,
    title: 'New Hiring Request',
    greeting: 'Hi team,',
    body: 'A new hiring request has been submitted through the platform.',
    infoRows: [
      { label: 'Company', value: e(input.companyName), highlight: true },
      ...(input.companySize ? [{ label: 'Company Size', value: e(input.companySize) }] : []),
      ...(input.companyWebsite ? [{ label: 'Website', value: e(input.companyWebsite) }] : []),
      { label: 'Contact', value: e(`${input.contactName || ''} — ${input.contactEmail}`.trim()) },
      { label: 'Role', value: e(input.roleTitle) },
      ...(input.seniority ? [{ label: 'Seniority', value: e(input.seniority) }] : []),
      ...(input.remoteType ? [{ label: 'Work Mode', value: e(input.remoteType) }] : []),
      ...(input.location ? [{ label: 'Location', value: e(input.location) }] : []),
      ...(input.techStack.length ? [{ label: 'Skills', value: e(input.techStack.join(', ')) }] : []),
      { label: 'Budget', value: e(budgetLine), highlight: true },
      ...(input.urgency ? [{ label: 'Urgency', value: e(input.urgency) }] : []),
      ...(input.workingHours ? [{ label: 'Working Hours', value: e(input.workingHours) }] : []),
    ],
    buttonText: 'Review Request',
    buttonUrl: `${siteUrl()}/dashboard/client-requests`,
  })

  await sendEmail({
    to: input.contactEmail,
    subject: `We received your hiring request — ${input.roleTitle}`,
    title: 'Hiring Request Received',
    greeting: `Dear ${e(input.contactName || input.companyName)},`,
    body: `Thank you for submitting a hiring request for <strong>${e(input.roleTitle)}</strong>. Our team is reviewing the details and will be in touch within 24 hours to confirm next steps.`,
    infoRows: [
      { label: 'Role', value: e(input.roleTitle) },
      { label: 'Company', value: e(input.companyName) },
      { label: 'Submitted', value: new Date().toLocaleDateString(), highlight: true },
    ],
    footer: 'If you need to make changes or have any questions, simply reply to this email.',
  })

  return saved
}

export async function loadHiringRequest(id: string): Promise<Client_Requests> {
  if (!isValidId(id)) throw notFound('Hiring request')
  const r = await prisma.client_Requests.findUnique({ where: { id } })
  if (!r) throw notFound('Hiring request')
  return r
}

/**
 * Admin: approve -> creates a published job from the request (website:
 * /api/client-requests/approve). The job belongs to the company that sent the
 * request, or to the approving admin for requests sent without an account.
 * The API also tells the company (bell notification); the website does not.
 */
export async function approveHiringRequest(admin: AuthUser, request: Client_Requests) {
  if (request.status === 'approved') throw invalidState('This request has already been approved.')

  const descriptionParts: string[] = []
  if (request.requirements) descriptionParts.push(request.requirements)
  if (request.tech_stack?.length) descriptionParts.push(`Required skills: ${request.tech_stack.join(', ')}`)
  if (request.working_hours) descriptionParts.push(`Working hours: ${request.working_hours}`)
  const description = descriptionParts.join('\n\n') || 'No additional details provided.'

  const job = await prisma.$transaction(async tx => {
    // Guard against double taps: only one approval can win.
    const { count } = await tx.client_Requests.updateMany({
      where: { id: request.id, status: { not: 'approved' } },
      data: { status: 'approved' },
    })
    if (count === 0) throw invalidState('This request has already been approved.')

    return tx.job.create({
      data: {
        title: request.role_title,
        company: request.company_name,
        location: request.location || 'Remote',
        type: 'Full-time',
        description,
        salaryMin: request.budget_min || 0,
        salaryMax: request.budget_max || 0,
        currency: request.currency || 'USD',
        salaryPeriod: request.budgetPeriod || 'month',
        seniority: request.seniority || null,
        remoteType: request.remoteType || null,
        skills: request.tech_stack || [],
        requirements: request.requirements || null,
        recruiterId: request.userId || admin.id,
        status: 'published',
      },
    })
  })

  if (request.userId) {
    await notifyUsers([request.userId], {
      type: 'request_approved',
      title: 'Hiring request approved',
      message: `Your request for ${request.role_title} was approved and the job is now live.`,
      link: '/dashboard/my-requests',
    })
  }
  return job
}

/** Admin: reject (website: /api/client-requests/reject). Only requests still under review. */
export async function rejectHiringRequest(request: Client_Requests) {
  if (request.status === 'rejected') throw invalidState('This request has already been rejected.')
  if (request.status === 'approved') {
    throw invalidState('This request was already approved and its job is live. Close the job instead.')
  }
  const updated = await prisma.client_Requests.update({ where: { id: request.id }, data: { status: 'rejected' } })
  if (request.userId) {
    await notifyUsers([request.userId], {
      type: 'request_rejected',
      title: 'Hiring request not approved',
      message: `Your request for ${request.role_title} was not approved. Contact ${HR_EMAIL} for details.`,
      link: '/dashboard/my-requests',
    })
  }
  return updated
}
