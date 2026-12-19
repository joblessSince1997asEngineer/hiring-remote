import { ADMIN, authRoute, ok } from '@/lib/mobile-api/http'
import { prisma } from '@/lib/prisma'
import { hiringRequestDto, jobDetailDto } from '@/lib/mobile-api/serializers'
import { approveHiringRequest, loadHiringRequest } from '@/lib/mobile-api/services/hiring-requests'

/**
 * POST /api/mobile/v1/admin/hiring-requests/{id}/approve
 * Creates and publishes a job from the request (owned by the requesting company,
 * or by you if it was sent without an account).
 */
export const POST = authRoute<{ id: string }>(ADMIN, async ({ params, user }) => {
  const request = await loadHiringRequest(params.id)
  const job = await approveHiringRequest(user, request)
  const fresh = await prisma.client_Requests.findUniqueOrThrow({ where: { id: request.id } })
  return ok({ request: hiringRequestDto(fresh), job: jobDetailDto(job) }, { status: 201 })
})
