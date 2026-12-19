import { prisma } from '@/lib/prisma'
import { authRoute, ok, SUPER_ADMIN } from '@/lib/mobile-api/http'

/** GET /api/mobile/v1/super-admin/stats — the website's founder overview, plus accounts by role and revenue. */
export const GET = authRoute(SUPER_ADMIN, async () => {
  const [jobs, applications, pendingApplications, roles, users, revenue, pendingRevenue] = await Promise.all([
    prisma.job.count(),
    prisma.application.count(),
    prisma.application.count({ where: { status: 'pending' } }),
    prisma.roles.groupBy({ by: ['role'], _count: { _all: true } }),
    prisma.user.count({ where: { role: { not: 'deleted' } } }),
    prisma.invoice.aggregate({ where: { status: 'paid' }, _sum: { amount: true } }),
    prisma.invoice.aggregate({ where: { status: 'pending' }, _sum: { amount: true } }),
  ])
  const byRole = Object.fromEntries(roles.map(r => [r.role, r._count._all]))
  const nonCandidates = roles.filter(r => r.role !== 'candidate').reduce((n, r) => n + r._count._all, 0)
  return ok({
    activeJobs: jobs,
    totalApplications: applications,
    pendingApplications,
    accounts: {
      total: users,
      candidates: Math.max(0, users - nonCandidates + (byRole.deleted ?? 0)),
      companies: byRole.recruiter ?? 0,
      admins: byRole.admin ?? 0,
      superAdmins: byRole.super_admin ?? 0,
      suspended: byRole.suspended ?? 0,
    },
    revenue: { paid: revenue._sum.amount ?? 0, outstanding: pendingRevenue._sum.amount ?? 0, currency: 'USD' },
  })
})
