import { prisma } from '@/lib/prisma'
import { ADMIN, authRoute, ok } from '@/lib/mobile-api/http'
import { serializeStaffApplications } from '@/lib/mobile-api/services/applications'
import { serializeStaffInterviews } from '@/lib/mobile-api/services/interviews'

/**
 * GET /api/mobile/v1/admin/dashboard
 * The website's admin dashboard numbers, plus the queues an admin works through.
 */
export const GET = authRoute(ADMIN, async ({ user }) => {
  const now = new Date()
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000)
  const [
    jobs,
    candidates,
    applications,
    interviewsPending,
    hireApprovalsPending,
    invoicesDue,
    overdueInvoices,
    screeningsToReview,
    hiringRequestsToReview,
    unreadContactMessages,
    staleInterviews,
    completionRequests,
    recent,
    upcoming,
  ] = await Promise.all([
    prisma.job.count(),
    prisma.candidateProfile.count(),
    prisma.application.count(),
    prisma.interview.count({ where: { status: 'pending' } }),
    prisma.application.count({ where: { status: 'hire_pending' } }),
    prisma.invoice.count({ where: { status: 'pending' } }),
    prisma.invoice.count({ where: { status: 'pending', dueAt: { lt: now } } }),
    prisma.application.count({ where: { screeningStatus: 'submitted' } }),
    prisma.client_Requests.count({ where: { status: 'pending_review' } }),
    prisma.contactMessage.count({ where: { read: false } }),
    prisma.interview.count({ where: { status: 'scheduled', scheduledDate: { lt: dayAgo } } }),
    prisma.interview.count({ where: { status: 'completion_requested' } }),
    prisma.application.findMany({ orderBy: { appliedAt: 'desc' }, take: 5, include: { job: true } }),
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
  ])

  return ok({
    stats: { jobs, candidates, applications, interviewsPending, hireApprovalsPending, invoicesDue },
    queues: {
      hireApprovalsPending,
      screeningsToReview,
      hiringRequestsToReview,
      interviewsToSchedule: interviewsPending,
      interviewCompletionRequests: completionRequests,
      staleInterviews,
      overdueInvoices,
      unreadContactMessages,
    },
    recentApplications: await serializeStaffApplications(recent, 'admin'),
    upcomingInterviews: await serializeStaffInterviews(upcoming, user, 'admin'),
  })
})
