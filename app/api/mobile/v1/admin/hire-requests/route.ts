import { prisma } from '@/lib/prisma'
import { ADMIN, authRoute, ok, pageMeta, readPagination } from '@/lib/mobile-api/http'
import { serializeStaffApplications } from '@/lib/mobile-api/services/applications'

/**
 * GET /api/mobile/v1/admin/hire-requests — "Hire Approvals": applications whose
 * company asked to hire (status hire_pending), newest request first.
 * Approve or decline with POST /admin/applications/{id}/approve-hire | decline-hire.
 */
export const GET = authRoute(ADMIN, async ({ req }) => {
  const { page, pageSize, skip, take } = readPagination(req)
  const where = { status: 'hire_pending' }
  const [apps, total] = await Promise.all([
    prisma.application.findMany({ where, orderBy: { hireRequestedAt: 'desc' }, include: { job: true }, skip, take }),
    prisma.application.count({ where }),
  ])
  return ok(await serializeStaffApplications(apps, 'admin'), { meta: pageMeta(page, pageSize, total) })
})
