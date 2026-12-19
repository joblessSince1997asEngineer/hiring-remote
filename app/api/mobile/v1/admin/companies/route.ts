import { prisma } from '@/lib/prisma'
import { ADMIN, authRoute, ok, pageMeta, query, readPagination } from '@/lib/mobile-api/http'
import { iso, subscriptionDto } from '@/lib/mobile-api/serializers'

/**
 * GET /api/mobile/v1/admin/companies?q=acme&page=&pageSize=
 * Company (recruiter) accounts — the owners you can pick when posting a job or
 * adding a subscription.
 */
export const GET = authRoute(ADMIN, async ({ req }) => {
  const { page, pageSize, skip, take } = readPagination(req)
  const q = (query(req).get('q') || '').trim().slice(0, 100)
  const roleRows = await prisma.roles.findMany({ where: { role: 'recruiter' } })
  const scheduleBy = new Map(roleRows.map(r => [r.user_id, r.allowRecruiterSchedule]))
  const where = {
    id: { in: roleRows.map(r => r.user_id) },
    ...(q ? { email: { contains: q, mode: 'insensitive' as const } } : {}),
  }
  const [users, total] = await Promise.all([
    prisma.user.findMany({ where, orderBy: { email: 'asc' }, skip, take, include: { subscription: true } }),
    prisma.user.count({ where }),
  ])
  const jobCounts = await prisma.job.groupBy({
    by: ['recruiterId'],
    where: { recruiterId: { in: users.map(u => u.id) } },
    _count: { _all: true },
  })
  return ok(
    users.map(u => ({
      id: u.id,
      email: u.email,
      createdAt: iso(u.createdAt),
      allowRecruiterSchedule: scheduleBy.get(u.id) ?? false,
      jobCount: jobCounts.find(c => c.recruiterId === u.id)?._count._all ?? 0,
      subscription: subscriptionDto(u.subscription),
    })),
    { meta: pageMeta(page, pageSize, total) }
  )
})
