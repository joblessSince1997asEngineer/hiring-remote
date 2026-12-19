import { getApplication } from '@/lib/mobile-api/handlers/staff'

/** GET /api/mobile/v1/admin/applications/{id} — includes screening status, notes and placement fee. */
export const GET = getApplication('admin')
