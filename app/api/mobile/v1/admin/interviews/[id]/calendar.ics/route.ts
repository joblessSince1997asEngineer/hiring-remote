import { interviewCalendarRoute } from '@/lib/mobile-api/handlers/staff'

/** GET /api/mobile/v1/admin/interviews/{id}/calendar.ics */
export const GET = interviewCalendarRoute('admin')
