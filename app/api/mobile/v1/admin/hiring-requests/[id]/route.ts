import { ADMIN, authRoute, ok } from '@/lib/mobile-api/http'
import { hiringRequestDto } from '@/lib/mobile-api/serializers'
import { loadHiringRequest } from '@/lib/mobile-api/services/hiring-requests'

/** GET /api/mobile/v1/admin/hiring-requests/{id} */
export const GET = authRoute<{ id: string }>(ADMIN, async ({ params }) => ok(hiringRequestDto(await loadHiringRequest(params.id))))
