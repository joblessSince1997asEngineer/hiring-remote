import { prisma } from '@/lib/prisma'
import { ADMIN, authRoute, created, ok, pageMeta, queryEnum, readJson, readPagination } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { SUBSCRIPTION_STATUSES, SUBSCRIPTION_TIERS } from '@/lib/mobile-api/constants'
import { subscriptionDto } from '@/lib/mobile-api/serializers'
import { createSubscription } from '@/lib/mobile-api/services/admin'

/** GET /api/mobile/v1/admin/subscriptions?status=active|expired|cancelled — newest first, with the company email. */
export const GET = authRoute(ADMIN, async ({ req }) => {
  const { page, pageSize, skip, take } = readPagination(req)
  const status = queryEnum(req, 'status', SUBSCRIPTION_STATUSES)
  const where = status ? { status } : {}
  const [subs, total] = await Promise.all([
    prisma.subscription.findMany({ where, orderBy: { createdAt: 'desc' }, include: { user: { select: { email: true } } }, skip, take }),
    prisma.subscription.count({ where }),
  ])
  return ok(subs.map(s => subscriptionDto(s, s.user?.email)), { meta: pageMeta(page, pageSize, total) })
})

/**
 * POST /api/mobile/v1/admin/subscriptions
 * body: { "userId": "<company id>", "tier": "starter" | "growth" | "enterprise", "durationDays": 365 }
 * One subscription per company ($5,000 first year, $4,000 renewal, as on the website).
 */
export const POST = authRoute(ADMIN, async ({ req }) => {
  const f = new Fields(await readJson(req))
  const userId = f.id('userId', { label: 'Company' })
  const tier = f.oneOf('tier', SUBSCRIPTION_TIERS.map(t => t.value), { required: true, label: 'Tier' })
  const durationDays = f.int('durationDays', { min: 1, max: 3650, label: 'Duration (days)' }) ?? 365
  f.assert()
  const sub = await createSubscription({ userId: userId!, tier: tier!, durationDays })
  const email = (await prisma.user.findUnique({ where: { id: sub.userId }, select: { email: true } }))?.email
  return created(subscriptionDto(sub, email))
})
