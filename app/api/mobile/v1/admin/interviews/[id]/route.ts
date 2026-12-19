import { getInterview } from '@/lib/mobile-api/handlers/staff'

/** GET /api/mobile/v1/admin/interviews/{id} */
export const GET = getInterview('admin')
