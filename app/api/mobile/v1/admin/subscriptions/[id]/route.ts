import { prisma } from '@/lib/prisma'
import { notFound } from '@/lib/mobile-api/errors'
import { ADMIN, authRoute, ok, readJson } from '@/lib/mobile-api/http'
import { Fields, isValidId } from '@/lib/mobile-api/validate'
import { SUBSCRIPTION_STATUSES, SUBSCRIPTION_TIERS } from '@/lib/mobile-api/constants'
import { subscriptionDto } from '@/lib/mobile-api/serializers'

async function load(id: string) {
  if (!isValidId(id)) throw notFound('Subscription')
  const sub = await prisma.subscription.findUnique({ where: { id }, include: { user: { select: { email: true } } } })
  if (!sub) throw notFound('Subscription')
  return sub
}

/** GET /api/mobile/v1/admin/subscriptions/{id} */
export const GET = authRoute<{ id: string }>(ADMIN, async ({ params }) => {
  const sub = await load(params.id)
  return ok(subscriptionDto(sub, sub.user?.email))
})

/**
 * PATCH /api/mobile/v1/admin/subscriptions/{id}
 * body (any of): { "tier", "status": "active" | "expired" | "cancelled", "expiresAt": "ISO date", "renewalReminderSentAt": "ISO date" | null }
 */
export const PATCH = authRoute<{ id: string }>(ADMIN, async ({ req, params }) => {
  const sub = await load(params.id)
  const f = new Fields(await readJson(req))
  const tier = f.oneOf('tier', SUBSCRIPTION_TIERS.map(t => t.value), { label: 'Tier' })
  const status = f.oneOf('status', SUBSCRIPTION_STATUSES, { label: 'Status' })
  const expiresAt = f.date('expiresAt', { label: 'Expiry date' })
  const reminder = f.date('renewalReminderSentAt', { label: 'Renewal reminder date' })
  if (tier === undefined && status === undefined && expiresAt === undefined && reminder === undefined) {
    f.fail('body', 'Send at least one field to change.')
  }
  if (tier === null) f.fail('tier', 'Tier cannot be empty.')
  if (status === null) f.fail('status', 'Status cannot be empty.')
  if (expiresAt === null) f.fail('expiresAt', 'Expiry date cannot be empty.')
  f.assert()
  const updated = await prisma.subscription.update({
    where: { id: sub.id },
    data: {
      ...(tier ? { tier } : {}),
      ...(status ? { status } : {}),
      ...(expiresAt ? { expiresAt } : {}),
      ...(reminder !== undefined ? { renewalReminderSentAt: reminder } : {}),
    },
  })
  return ok(subscriptionDto(updated, sub.user?.email))
})

/** DELETE /api/mobile/v1/admin/subscriptions/{id} */
export const DELETE = authRoute<{ id: string }>(ADMIN, async ({ params }) => {
  const sub = await load(params.id)
  await prisma.subscription.delete({ where: { id: sub.id } })
  return ok({ deleted: true })
})
