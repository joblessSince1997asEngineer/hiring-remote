import { requestApplicationInterview } from '@/lib/mobile-api/handlers/staff'

/** POST /api/mobile/v1/company/applications/{id}/request-interview   body: { "attend": true } */
export const POST = requestApplicationInterview('company')
