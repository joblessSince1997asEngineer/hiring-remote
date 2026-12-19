import { prisma } from '@/lib/prisma'
import { ADMIN, authRoute, ok, pageMeta, query, readPagination } from '@/lib/mobile-api/http'
import { contactMessageDto } from '@/lib/mobile-api/serializers'

/** GET /api/mobile/v1/admin/contact-messages?unreadOnly=true — newest first; meta.unreadCount for the badge. */
export const GET = authRoute(ADMIN, async ({ req }) => {
  const { page, pageSize, skip, take } = readPagination(req)
  const where = query(req).get('unreadOnly') === 'true' ? { read: false } : {}
  const [rows, total, unreadCount] = await Promise.all([
    prisma.contactMessage.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }),
    prisma.contactMessage.count({ where }),
    prisma.contactMessage.count({ where: { read: false } }),
  ])
  return ok(rows.map(contactMessageDto), { meta: { ...pageMeta(page, pageSize, total), unreadCount } })
})
