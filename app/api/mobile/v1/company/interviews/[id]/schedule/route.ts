import { scheduleInterviewRoute } from '@/lib/mobile-api/handlers/staff'

/** POST /api/mobile/v1/company/interviews/{id}/schedule — only if an admin allowed your account to schedule. */
export const POST = scheduleInterviewRoute('company')
