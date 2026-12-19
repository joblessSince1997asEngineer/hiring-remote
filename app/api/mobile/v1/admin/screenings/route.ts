import { prisma } from '@/lib/prisma'
import { ADMIN, authRoute, ok, pageMeta, queryEnum, readPagination } from '@/lib/mobile-api/http'
import { serializeStaffApplications } from '@/lib/mobile-api/services/applications'

/**
 * GET /api/mobile/v1/admin/screenings?status=submitted|reviewed|pending
 * The website's Screenings page: "submitted" = waiting for review (default),
 * "reviewed" = approved or rejected, "pending" = invited, not yet submitted.
 */
export const GET = authRoute(ADMIN, async ({ req }) => {
  const { page, pageSize, skip, take } = readPagination(req)
  const view = queryEnum(req, 'status', ['submitted', 'reviewed', 'pending'] as const) ?? 'submitted'
  const where =
    view === 'reviewed'
      ? { screeningStatus: { in: ['approved', 'rejected'] } }
      : { screeningStatus: view }
  const orderBy =
    view === 'reviewed'
      ? { screeningReviewedAt: 'desc' as const }
      : view === 'submitted'
        ? { screeningSubmittedAt: 'desc' as const }
        : { screeningStartedAt: 'desc' as const }
  const [apps, total] = await Promise.all([
    prisma.application.findMany({ where, orderBy, include: { job: true }, skip, take }),
    prisma.application.count({ where }),
  ])
  return ok(await serializeStaffApplications(apps, 'admin'), { meta: pageMeta(page, pageSize, total) })
})
