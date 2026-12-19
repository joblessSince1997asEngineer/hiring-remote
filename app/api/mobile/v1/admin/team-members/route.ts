import { listPanelMembers } from '@/lib/mobile-api/handlers/staff'

/** GET /api/mobile/v1/admin/team-members — admins and companies, for interview panels. */
export const GET = listPanelMembers('admin')
