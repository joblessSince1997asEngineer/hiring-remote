import { completeInterviewRoute } from '@/lib/mobile-api/handlers/staff'

/** POST /api/mobile/v1/admin/interviews/{id}/complete — also confirms a company's "mark as done". */
export const POST = completeInterviewRoute('admin')
