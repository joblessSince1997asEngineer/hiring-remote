import { prisma } from '@/lib/prisma'
import { authRoute, ok } from '@/lib/mobile-api/http'

/** POST /api/mobile/v1/notifications/read-all — marks every notification as read. */
export const POST = authRoute('any', async ({ user }) => {
  const { count } = await prisma.notification.updateMany({
    where: { userId: user.id, read: false },
    data: { read: true },
  })
  return ok({ updated: count, unreadCount: 0 })
})
