import { prisma } from '@/lib/prisma'
import { authRoute, COMPANY, ok } from '@/lib/mobile-api/http'
import { SUBSCRIPTION_TIERS } from '@/lib/mobile-api/constants'
import { subscriptionDto } from '@/lib/mobile-api/serializers'

/**
 * GET /api/mobile/v1/company/subscription
 * Your annual plan (set up by an admin). While active, invoices get the tier
 * discount (Starter 50%, Growth 25%, Enterprise 15%). `subscription` is null without a plan.
 */
export const GET = authRoute(COMPANY, async ({ user }) => {
  const sub = await prisma.subscription.findUnique({ where: { userId: user.id } })
  return ok({ subscription: subscriptionDto(sub), tiers: SUBSCRIPTION_TIERS })
})
