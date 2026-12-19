import { scheduleInterviewRoute } from '@/lib/mobile-api/handlers/staff'

/** POST /api/mobile/v1/admin/interviews/{id}/schedule — schedule or reschedule. */
export const POST = scheduleInterviewRoute('admin')
