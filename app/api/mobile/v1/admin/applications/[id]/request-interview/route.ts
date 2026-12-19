import { requestApplicationInterview } from '@/lib/mobile-api/handlers/staff'

/** POST /api/mobile/v1/admin/applications/{id}/request-interview — creates a pending interview to schedule. */
export const POST = requestApplicationInterview('admin')
