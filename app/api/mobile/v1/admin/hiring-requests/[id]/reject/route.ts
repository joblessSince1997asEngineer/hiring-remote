import { ADMIN, authRoute, ok } from '@/lib/mobile-api/http'
import { hiringRequestDto } from '@/lib/mobile-api/serializers'
import { loadHiringRequest, rejectHiringRequest } from '@/lib/mobile-api/services/hiring-requests'

/** POST /api/mobile/v1/admin/hiring-requests/{id}/reject — only requests still under review. */
export const POST = authRoute<{ id: string }>(ADMIN, async ({ params }) => {
  const request = await loadHiringRequest(params.id)
  return ok(hiringRequestDto(await rejectHiringRequest(request)))
})
