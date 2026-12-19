import { prisma } from '@/lib/prisma'
import { ADMIN, authRoute, ok, pageMeta, queryEnum, readPagination } from '@/lib/mobile-api/http'
import { HIRING_REQUEST_STATUSES } from '@/lib/mobile-api/constants'
import { hiringRequestDto } from '@/lib/mobile-api/serializers'

/** GET /api/mobile/v1/admin/hiring-requests?status=pending_review|approved|rejected — "Client Requests". */
export const GET = authRoute(ADMIN, async ({ req }) => {
  const { page, pageSize, skip, take } = readPagination(req)
  const status = queryEnum(req, 'status', HIRING_REQUEST_STATUSES)
  const where = status ? { status } : {}
  const [rows, total] = await Promise.all([
    prisma.client_Requests.findMany({ where, orderBy: { created_at: 'desc' }, skip, take }),
    prisma.client_Requests.count({ where }),
  ])
  return ok(rows.map(hiringRequestDto), { meta: pageMeta(page, pageSize, total) })
})
