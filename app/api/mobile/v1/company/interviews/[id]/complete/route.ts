import { completeInterviewRoute } from '@/lib/mobile-api/handlers/staff'

/** POST /api/mobile/v1/company/interviews/{id}/complete — panel members and the requester. */
export const POST = completeInterviewRoute('company')
