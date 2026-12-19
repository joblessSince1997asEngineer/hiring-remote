import { prisma } from '@/lib/prisma'
import { authRoute, COMPANY, ok, pageMeta, readPagination } from '@/lib/mobile-api/http'
import { hiringRequestDto } from '@/lib/mobile-api/serializers'

/**
 * GET /api/mobile/v1/company/hiring-requests — "My Hiring Requests": requests sent
 * from your account, or sent with your email before you had an account.
 * Send new ones with POST /api/mobile/v1/hiring-requests.
 */
export const GET = authRoute(COMPANY, async ({ req, user }) => {
  const { page, pageSize, skip, take } = readPagination(req)
  const where = { OR: [{ userId: user.id }, { contact_email: { equals: user.email, mode: 'insensitive' as const } }] }
  const [rows, total] = await Promise.all([
    prisma.client_Requests.findMany({ where, orderBy: { created_at: 'desc' }, skip, take }),
    prisma.client_Requests.count({ where }),
  ])
  return ok(rows.map(hiringRequestDto), { meta: pageMeta(page, pageSize, total) })
})
