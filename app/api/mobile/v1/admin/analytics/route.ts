import { prisma } from '@/lib/prisma'
import { ADMIN, authRoute, ok, queryEnum } from '@/lib/mobile-api/http'

const DAY = 24 * 60 * 60 * 1000

/**
 * GET /api/mobile/v1/admin/analytics?range=7d|30d|90d|all
 * Same numbers and charts as the website's Analytics page.
 */
export const GET = authRoute(ADMIN, async ({ req }) => {
  const range = queryEnum(req, 'range', ['7d', '30d', '90d', 'all'] as const) ?? 'all'
  const days = { '7d': 7, '30d': 30, '90d': 90, all: 0 }[range]
  const since = days ? new Date(Date.now() - days * DAY) : null

  const [jobs, candidates, applications, interviews, hires, revenue, appDates, hireDates, byCategory] = await Promise.all([
    prisma.job.count({ where: since ? { postedAt: { gte: since } } : {} }),
    prisma.candidateProfile.count({ where: since ? { createdAt: { gte: since } } : {} }),
    prisma.application.count({ where: since ? { appliedAt: { gte: since } } : {} }),
    prisma.interview.count({ where: since ? { createdAt: { gte: since } } : {} }),
    prisma.application.count({ where: { status: 'hired', ...(since ? { appliedAt: { gte: since } } : {}) } }),
    prisma.invoice.aggregate({ where: { status: 'paid', ...(since ? { paidAt: { gte: since } } : {}) }, _sum: { amount: true } }),
    prisma.application.findMany({ where: since ? { appliedAt: { gte: since } } : {}, select: { appliedAt: true }, orderBy: { appliedAt: 'asc' } }),
    prisma.application.findMany({
      where: { status: 'hired', ...(since ? { appliedAt: { gte: since } } : {}) },
      select: { appliedAt: true },
      orderBy: { appliedAt: 'asc' },
    }),
    prisma.job.groupBy({ by: ['category'], _count: { id: true }, where: since ? { postedAt: { gte: since } } : {} }),
  ])

  const perDay = new Map<string, number>()
  for (const a of appDates) {
    const key = new Date(a.appliedAt).toISOString().slice(0, 10)
    perDay.set(key, (perDay.get(key) ?? 0) + 1)
  }
  const perMonth = new Map<string, number>()
  for (const h of hireDates) {
    const key = new Date(h.appliedAt).toISOString().slice(0, 7)
    perMonth.set(key, (perMonth.get(key) ?? 0) + 1)
  }

  return ok({
    range,
    kpi: {
      jobs,
      candidates,
      applications,
      interviews,
      hires,
      revenue: revenue._sum.amount ?? 0,
      currency: 'USD',
      conversionRate: applications > 0 ? Number(((hires / applications) * 100).toFixed(1)) : 0,
    },
    applicationsOverTime: [...perDay].map(([date, count]) => ({ date, count })),
    hiresPerMonth: [...perMonth].map(([month, count]) => ({ month, count })),
    jobsByCategory: byCategory.map(g => ({ category: g.category || 'Uncategorized', count: g._count.id })),
  })
})
