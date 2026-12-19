import { getApplicationCv } from '@/lib/mobile-api/handlers/staff'

/** GET /api/mobile/v1/admin/applications/{id}/cv — link valid for 1 hour. */
export const GET = getApplicationCv('admin')
