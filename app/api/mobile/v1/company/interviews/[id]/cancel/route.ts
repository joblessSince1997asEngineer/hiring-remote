import { cancelInterviewRoute } from '@/lib/mobile-api/handlers/staff'

/** POST /api/mobile/v1/company/interviews/{id}/cancel — only interviews you requested. */
export const POST = cancelInterviewRoute('company')
