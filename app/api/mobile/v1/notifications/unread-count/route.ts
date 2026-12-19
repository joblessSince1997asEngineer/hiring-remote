import { prisma } from '@/lib/prisma'
import { authRoute, ok } from '@/lib/mobile-api/http'

/** GET /api/mobile/v1/notifications/unread-count — cheap call for the badge. */
export const GET = authRoute('any', async ({ user }) => {
  const unreadCount = await prisma.notification.count({ where: { userId: user.id, read: false } })
  return ok({ unreadCount })
})
