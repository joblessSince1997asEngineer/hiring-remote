import { getInterview } from '@/lib/mobile-api/handlers/staff'

/** GET /api/mobile/v1/company/interviews/{id} */
export const GET = getInterview('company')
