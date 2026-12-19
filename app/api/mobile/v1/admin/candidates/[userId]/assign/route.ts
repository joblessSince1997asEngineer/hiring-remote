import { ADMIN, authRoute, ok, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { prisma } from '@/lib/prisma'
import { assignCandidate } from '@/lib/mobile-api/services/admin'
import { serializeStaffApplication } from '@/lib/mobile-api/services/applications'

/**
 * POST /api/mobile/v1/admin/candidates/{userId}/assign   body: { "jobId": "..." }
 * Puts the candidate forward for a job (application source "admin_assigned").
 * If they already applied, the application's CV is refreshed instead (created: false).
 */
export const POST = authRoute<{ userId: string }>(ADMIN, async ({ req, params }) => {
  const f = new Fields(await readJson(req))
  const jobId = f.id('jobId', { label: 'Job' })
  f.assert()
  const { application, created } = await assignCandidate(params.userId, jobId!)
  const full = await prisma.application.findUniqueOrThrow({ where: { id: application.id }, include: { job: true } })
  return ok({ created, application: await serializeStaffApplication(full, 'admin') }, { status: created ? 201 : 200 })
})
