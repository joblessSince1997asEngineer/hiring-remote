import { prisma } from '@/lib/prisma'
import { authRoute, COMPANY, ok } from '@/lib/mobile-api/http'
import { invoiceDto, subscriptionDto } from '@/lib/mobile-api/serializers'
import { companyJobIds } from '@/lib/mobile-api/services/scope'
import { serializeStaffApplications } from '@/lib/mobile-api/services/applications'
import { serializeStaffInterviews } from '@/lib/mobile-api/services/interviews'

/**
 * GET /api/mobile/v1/company/dashboard
 * Same numbers as the website dashboard for companies: jobs, candidates,
 * applications, interviews waiting to be scheduled, hires waiting for approval,
 * invoices due; plus unpaid invoices, recent applications and upcoming interviews.
 */
export const GET = authRoute(COMPANY, async ({ user }) => {
  const jobIds = await companyJobIds(user.id)
  const now = new Date()

  const [
    applications,
    interviewsPending,
    hireApprovalsPending,
    pendingInvoices,
    candidates,
    recent,
    upcoming,
    subscription,
  ] = await Promise.all([
    prisma.application.count({ where: { jobId: { in: jobIds } } }),
    prisma.interview.count({ where: { jobId: { in: jobIds }, status: 'pending' } }),
    prisma.application.count({ where: { jobId: { in: jobIds }, status: 'hire_pending' } }),
    prisma.invoice.findMany({
      where: { clientId: user.id, status: 'pending' },
      include: { application: { include: { job: true } } },
      orderBy: { dueAt: 'asc' },
    }),
    prisma.application.findMany({ where: { jobId: { in: jobIds } }, select: { userId: true }, distinct: ['userId'] }),
    prisma.application.findMany({ where: { jobId: { in: jobIds } }, orderBy: { appliedAt: 'desc' }, take: 5, include: { job: true } }),
    prisma.interview.findMany({
      where: {
        status: 'scheduled',
        scheduledDate: { gte: now },
        OR: [{ requestedByUserId: user.id }, { interviewers: { array_contains: [user.id] } }],
      },
      orderBy: { scheduledDate: 'asc' },
      take: 5,
      include: { job: true },
    }),
    prisma.subscription.findUnique({ where: { userId: user.id } }),
  ])

  return ok({
    stats: {
      jobs: jobIds.length,
      candidates: candidates.length,
      applications,
      interviewsPending,
      hireApprovalsPending,
      invoicesDue: pendingInvoices.length,
      overdueInvoices: pendingInvoices.filter(i => new Date(i.dueAt) < now).length,
    },
    canScheduleInterviews: user.canScheduleInterviews,
    subscription: subscriptionDto(subscription),
    pendingInvoices: pendingInvoices.map(i => invoiceDto(i)),
    recentApplications: await serializeStaffApplications(recent, 'company'),
    upcomingInterviews: await serializeStaffInterviews(upcoming, user, 'company'),
  })
})
