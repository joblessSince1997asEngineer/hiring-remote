import { getApplication } from '@/lib/mobile-api/handlers/staff'

/** GET /api/mobile/v1/company/applications/{id} */
export const GET = getApplication('company')
