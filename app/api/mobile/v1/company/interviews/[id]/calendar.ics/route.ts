import { interviewCalendarRoute } from '@/lib/mobile-api/handlers/staff'

/** GET /api/mobile/v1/company/interviews/{id}/calendar.ics */
export const GET = interviewCalendarRoute('company')
