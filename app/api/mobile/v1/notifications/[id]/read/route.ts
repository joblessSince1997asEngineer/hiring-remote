import { prisma } from '@/lib/prisma'
import { notFound } from '@/lib/mobile-api/errors'
import { authRoute, ok } from '@/lib/mobile-api/http'
import { isValidId } from '@/lib/mobile-api/validate'
import { notificationDto } from '@/lib/mobile-api/serializers'

/** POST /api/mobile/v1/notifications/{id}/read — marks one of your notifications as read. */
export const POST = authRoute<{ id: string }>('any', async ({ params, user }) => {
  if (!isValidId(params.id)) throw notFound('Notification')
  const existing = await prisma.notification.findUnique({ where: { id: params.id } })
  if (!existing || existing.userId !== user.id) throw notFound('Notification')

  const updated = existing.read
    ? existing
    : await prisma.notification.update({ where: { id: existing.id }, data: { read: true } })
  const unreadCount = await prisma.notification.count({ where: { userId: user.id, read: false } })
  return ok({ notification: notificationDto(updated), unreadCount })
})
