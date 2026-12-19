import { cancelInterviewRoute } from '@/lib/mobile-api/handlers/staff'

/** POST /api/mobile/v1/admin/interviews/{id}/cancel */
export const POST = cancelInterviewRoute('admin')
