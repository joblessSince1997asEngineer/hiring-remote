import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { authRoute, ok, pageMeta, query, readPagination } from '@/lib/mobile-api/http'
import { notificationDto } from '@/lib/mobile-api/serializers'

/**
 * GET /api/mobile/v1/notifications?page=1&pageSize=20&unreadOnly=true
 * The same in-app notifications the website shows in its bell menu, newest first.
 * meta.unreadCount is the badge number.
 */
export const GET = authRoute('any', async ({ req, user }) => {
  const { page, pageSize, skip, take } = readPagination(req)
  const unreadOnly = query(req).get('unreadOnly') === 'true'
  const where: Prisma.NotificationWhereInput = { userId: user.id, ...(unreadOnly ? { read: false } : {}) }

  const [rows, total, unreadCount] = await Promise.all([
    prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }),
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { userId: user.id, read: false } }),
  ])

  return ok(rows.map(notificationDto), { meta: { ...pageMeta(page, pageSize, total), unreadCount } })
})
