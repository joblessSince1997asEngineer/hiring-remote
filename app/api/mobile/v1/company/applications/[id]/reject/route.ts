import { rejectApplicationRoute } from '@/lib/mobile-api/handlers/staff'

/** POST /api/mobile/v1/company/applications/{id}/reject   body: { "reason": "min 10 characters" } */
export const POST = rejectApplicationRoute('company')
