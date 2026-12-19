import type { Interview, Invoice } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { sendEmail } from '@/lib/email-send'
import { ApiError, invalidState } from '../errors'
import type { AuthUser } from '../auth'
import {
  ACTIVE_INTERVIEW_STATUSES,
  HIRE_STAGE_STATUSES,
  HR_EMAIL,
  INVOICE_DUE_DAYS,
  siteUrl,
  tierDiscount,
} from '../constants'
import { notifyAdmins, notifyUsers } from '../notify'
import { escapeHtml } from '../html'
import { staffApplicationDto } from '../serializers'
import { latestInterviewsByApplication, type ApplicationWithJob } from './scope'

const isHireStage = (status: string) => (HIRE_STAGE_STATUSES as readonly string[]).includes(status)
const isActiveInterview = (i: Interview | null | undefined) =>
  !!i && (ACTIVE_INTERVIEW_STATUSES as readonly string[]).includes(i.status)

export type ApplicationActions = {
  canViewCv: boolean
  canRequestInterview: boolean
  canReject: boolean
  canRequestHire?: boolean
  canPayInvoice?: boolean
  canInviteToScreening?: boolean
  canReviewScreening?: boolean
  canApproveHire?: boolean
  canDeclineHire?: boolean
}

/**
 * Which buttons to show for an application — the same gating the website's
 * Applications screen uses.
 */
export function applicationActions(
  app: ApplicationWithJob,
  ctx: { interview?: Interview | null; invoice?: Invoice | null; jobHasScreeningQuestions?: boolean },
  audience: 'company' | 'admin'
): ApplicationActions {
  const hireStage = isHireStage(app.status)
  const base: ApplicationActions = {
    canViewCv: !!app.cv_url,
    canRequestInterview: !hireStage && !isActiveInterview(ctx.interview),
    canReject: !hireStage && app.status !== 'rejected',
  }
  if (audience === 'company') {
    return {
      ...base,
      canRequestHire: !hireStage && ctx.interview?.status === 'completed',
      canPayInvoice: app.status === 'awaiting_payment' && ctx.invoice?.status === 'pending',
    }
  }
  return {
    ...base,
    canInviteToScreening:
      !!ctx.jobHasScreeningQuestions && (app.screeningStatus === null || app.screeningStatus === 'rejected'),
    canReviewScreening: app.screeningStatus === 'submitted',
    canApproveHire: app.status === 'hire_pending',
    canDeclineHire: app.status === 'hire_pending',
  }
}

/** Loads profiles, emails, interviews and invoices for a page of applications in 4 queries. */
export async function serializeStaffApplications(apps: ApplicationWithJob[], audience: 'company' | 'admin') {
  const appIds = apps.map(a => a.id)
  const userIds = [...new Set(apps.map(a => a.userId))]
  const jobIds = [...new Set(apps.map(a => a.jobId))]

  const [profiles, users, interviews, invoices, questionCounts] = await Promise.all([
    prisma.candidateProfile.findMany({ where: { userId: { in: userIds } } }),
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true } }),
    latestInterviewsByApplication(appIds),
    prisma.invoice.findMany({ where: { applicationId: { in: appIds } } }),
    audience === 'admin'
      ? prisma.screeningQuestion.groupBy({ by: ['jobId'], where: { jobId: { in: jobIds } }, _count: { _all: true } })
      : Promise.resolve([] as { jobId: string; _count: { _all: number } }[]),
  ])

  const profileBy = new Map(profiles.map(p => [p.userId, p]))
  const emailBy = new Map(users.map(u => [u.id, u.email]))
  const invoiceBy = new Map(invoices.map(i => [i.applicationId, i]))
  const jobsWithQuestions = new Set(questionCounts.filter(q => q._count._all > 0).map(q => q.jobId))

  return apps.map(app => {
    const interview = interviews.get(app.id) ?? null
    const invoice = invoiceBy.get(app.id) ?? null
    return {
      ...staffApplicationDto(app, {
        profile: profileBy.get(app.userId) ?? null,
        email: emailBy.get(app.userId) ?? null,
        interview,
        invoice,
        audience,
      }),
      actions: applicationActions(
        app,
        { interview, invoice, jobHasScreeningQuestions: jobsWithQuestions.has(app.jobId) },
        audience
      ),
    }
  })
}

export async function serializeStaffApplication(app: ApplicationWithJob, audience: 'company' | 'admin') {
  const [dto] = await serializeStaffApplications([app], audience)
  return dto
}

// ── Actions ─────────────────────────────────────────────────────────────────

/** "Request Interview" on the Applications screen (website: /api/client-action, action "interview"). */
export async function requestInterview(user: AuthUser, app: ApplicationWithJob, opts: { attend: boolean }) {
  if (isHireStage(app.status)) {
    throw invalidState('This application is already in the hiring stage, so an interview can no longer be requested.')
  }

  const existing = await prisma.interview.findFirst({
    where: { OR: [{ applicationId: app.id }, { candidateId: app.userId, jobId: app.jobId }] },
    orderBy: { createdAt: 'desc' },
  })
  if (isActiveInterview(existing)) {
    throw invalidState('An interview has already been requested for this application.', {
      interviewId: existing!.id,
      interviewStatus: existing!.status,
    })
  }

  const requestedBy = user.isAdmin ? 'admin' : 'client'
  const fields = {
    status: 'pending',
    requestedBy,
    requestedByUserId: user.id,
    clientRequestedToAttend: user.isAdmin ? false : opts.attend,
  }

  const [interview] = await prisma.$transaction([
    existing
      ? // Re-open the cancelled interview so there is still one interview per application (as the website expects).
        prisma.interview.update({
          where: { id: existing.id },
          data: {
            ...fields,
            applicationId: app.id,
            scheduledDate: null,
            videoLink: null,
            clientNotes: null,
            candidateNotes: null,
            interviewers: [],
          },
        })
      : prisma.interview.create({
          data: { ...fields, applicationId: app.id, jobId: app.jobId, candidateId: app.userId },
        }),
    prisma.application.update({ where: { id: app.id }, data: { status: 'shortlisted' } }),
  ])

  if (!user.isAdmin) {
    await sendEmail({
      to: HR_EMAIL,
      subject: `Interview Requested — ${app.job.title}`,
      title: 'Interview Requested',
      greeting: 'Hi,',
      body: `
          <p>An interview has been requested for the following role:</p>
          <p><strong>${escapeHtml(app.job.title)}</strong></p>
          <p style="color:#64748b;font-size:13px;">
            Log in to the dashboard to schedule the interview.
          </p>
        `,
      buttonText: 'View Interviews',
      buttonUrl: `${siteUrl()}/dashboard/interviews`,
    })
  }

  return interview
}

/** "Reject" on the Applications screen (website requires a reason of at least 10 characters). */
export async function rejectApplication(app: ApplicationWithJob, reason: string) {
  if (isHireStage(app.status)) {
    throw invalidState('This application is already in the hiring stage and cannot be rejected.')
  }
  if (app.status === 'rejected') throw invalidState('This application has already been rejected.')

  return prisma.application.update({
    where: { id: app.id },
    data: { status: 'rejected', feedback: reason },
  })
}

/** Company: "Request Hire" (website: /api/hire-request). Only after the interview is completed. */
export async function requestHire(
  app: ApplicationWithJob,
  input: { planType: 'percentage' | 'flat'; notes: string | null }
) {
  if (isHireStage(app.status)) {
    throw invalidState('This application is already past the hire request stage.')
  }
  const interview = (await latestInterviewsByApplication([app.id])).get(app.id)
  if (interview?.status !== 'completed') {
    throw invalidState('The interview must be marked complete before you can request a hire.', {
      interviewStatus: interview?.status ?? null,
    })
  }

  const updated = await prisma.application.update({
    where: { id: app.id },
    data: {
      status: 'hire_pending',
      hirePlan: input.planType,
      hireNotes: input.notes,
      hireRequestedAt: new Date(),
    },
  })

  await notifyAdmins({
    type: 'hire_request',
    title: 'New hire request',
    message: `A client requested to hire a candidate for "${app.job.title}" (${input.planType === 'percentage' ? 'One-Time %' : 'Flat Fee'})`,
    link: '/dashboard/applications',
  })

  return updated
}

/** Admin: approve a hire request and issue the invoice (website: /api/hire-approve). */
export async function approveHire(
  app: ApplicationWithJob,
  input: { planType: 'percentage' | 'flat'; baseAmount: number }
) {
  if (app.status !== 'hire_pending') throw invalidState('This application is not waiting for hire approval.')

  const clientId = app.job.recruiterId
  if (!clientId) throw invalidState('This job has no company assigned, so no invoice can be issued.')

  const existing = await prisma.invoice.findUnique({ where: { applicationId: app.id } })
  if (existing) throw invalidState('An invoice already exists for this application.', { invoiceId: existing.id })

  const subscription = await prisma.subscription.findFirst({
    where: { userId: clientId, status: 'active', expiresAt: { gt: new Date() } },
  })
  const discountPercent = subscription ? tierDiscount(subscription.tier) : 0
  const amount = Math.round(input.baseAmount * (1 - discountPercent / 100))

  const dueAt = new Date()
  dueAt.setDate(dueAt.getDate() + INVOICE_DUE_DAYS)

  // Same numbering as the website (INV-YYYY-0001), retrying on a concurrent collision.
  for (let attempt = 0; attempt < 5; attempt++) {
    const year = new Date().getFullYear()
    const last = await prisma.invoice.findFirst({
      where: { invoiceNumber: { startsWith: `INV-${year}-` } },
      orderBy: { invoiceNumber: 'desc' },
      select: { invoiceNumber: true },
    })
    const lastSeq = last ? Number.parseInt(last.invoiceNumber.match(/INV-\d{4}-(\d+)/)?.[1] ?? '0', 10) : 0
    const invoiceNumber = `INV-${year}-${String(lastSeq + 1 + attempt).padStart(4, '0')}`

    try {
      const [invoice] = await prisma.$transaction([
        prisma.invoice.create({
          data: {
            invoiceNumber,
            applicationId: app.id,
            jobId: app.jobId,
            clientId,
            planType: input.planType,
            baseAmount: input.baseAmount,
            discountPercent,
            amount,
            status: 'pending',
            dueAt,
            remindersSent: [],
          },
        }),
        prisma.application.update({ where: { id: app.id }, data: { status: 'awaiting_payment' } }),
      ])

      await notifyUsers([clientId], {
        type: 'invoice_created',
        title: 'Hire approved — invoice ready',
        message: `Your hire has been approved. Invoice ${invoice.invoiceNumber} for $${amount.toLocaleString('en-US')} is due within ${INVOICE_DUE_DAYS} days.`,
        link: `/invoice?id=${invoice.id}`,
      })
      return invoice
    } catch (err) {
      const code = (err as { code?: string })?.code
      if (code === 'P2002') {
        // invoiceNumber taken by a concurrent approval, or the invoice for this application already exists
        const raced = await prisma.invoice.findUnique({ where: { applicationId: app.id } })
        if (raced) throw invalidState('An invoice already exists for this application.', { invoiceId: raced.id })
        continue
      }
      throw err
    }
  }
  throw new ApiError(500, 'INTERNAL_ERROR', 'Could not generate an invoice number. Please try again.')
}

/**
 * Admin: decline a hire request (website: /api/hire-reject). The application
 * goes back to "shortlisted" with the reason stored in `feedback`.
 * The website notifies the candidate by mistake; the API notifies the company
 * that made the request.
 */
export async function declineHire(app: ApplicationWithJob, reason: string) {
  if (app.status !== 'hire_pending') throw invalidState('This application is not waiting for hire approval.')

  const updated = await prisma.application.update({
    where: { id: app.id },
    data: { status: 'shortlisted', feedback: reason },
  })

  if (app.job.recruiterId) {
    await notifyUsers([app.job.recruiterId], {
      type: 'hire_rejected',
      title: 'Hire request not approved',
      message: `Admin did not approve the hire. Reason: ${reason}`,
      link: '/dashboard/applications',
    })
  }
  return updated
}

